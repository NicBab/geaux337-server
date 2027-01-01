import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createClerkClient } from "@clerk/backend";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../../src/app.js";
import { createClientService } from "../../src/modules/clients/clients.service.js";
import {
  createClientRepository,
  type ClientRepository,
} from "../../src/modules/clients/clients.repository.js";
import type { ClientAccount } from "../../src/modules/clients/clients.types.js";

const client: ClientAccount = {
  id: "user_registered",
  username: "registered_neighbor",
  name: null,
  email: null,
  emailVerified: false,
  phone: "+15550100000",
  phoneVerified: true,
  connectedAccounts: [],
  joined: "2026-12-20T12:00:00.000Z",
  lastActive: null,
  status: "active",
};

test("live client directory enforces the admin allowlist before any provider reads", async () => {
  let calls = 0;
  let query: { page: number; search: string } | undefined;
  const repository: ClientRepository = {
    async list(input) {
      calls++;
      query = input;
      return { clients: [client], total: 51, page: input.page, pageSize: 50 };
    },
    async find(id) {
      calls++;
      return id === client.id ? client : null;
    },
  };
  const app = createApp({
    databaseProbe: async () => true,
    authService: {
      ensureIdentity: async () => {
        throw new Error("Directory must not provision or mutate accounts");
      },
    },
    verifySession: async (token) =>
      token === "admin.valid.token"
        ? "user_admin"
        : token === "consumer.valid.token"
          ? "user_consumer"
          : null,
    authorizedParties: ["http://localhost:3003"],
    clientService: createClientService(repository, ["user_admin"]),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing server address");
    const endpoint = `http://127.0.0.1:${address.port}/api/v1/clients/admin`;
    const admin = { Authorization: "Bearer admin.valid.token" };
    const consumer = { Authorization: "Bearer consumer.valid.token" };
    for (const suffix of ["", "/" + client.id]) {
      assert.equal((await fetch(endpoint + suffix)).status, 401);
      assert.equal(
        (await fetch(endpoint + suffix, { headers: consumer })).status,
        403,
      );
    }
    assert.equal(calls, 0);
    for (const suffix of [
      "?page=-1",
      "?page=foo",
      "?sort=invalid",
      "?direction=invalid",
      "/bad-id",
      "?search=" + "a".repeat(201),
    ]) {
      assert.equal(
        (await fetch(endpoint + suffix, { headers: admin })).status,
        400,
      );
    }
    assert.equal(calls, 0);
    const list = await fetch(endpoint + "?page=2&search=%20registered%20", {
      headers: admin,
    });
    assert.equal(list.status, 200);
    assert.equal(list.headers.get("cache-control"), "no-store");
    assert.deepEqual(query, { page: 2, search: "registered" });
    assert.deepEqual(await list.json(), {
      clients: [client],
      total: 51,
      page: 2,
      pageSize: 50,
    });
    const detail = await fetch(endpoint + "/" + client.id, { headers: admin });
    assert.equal(detail.status, 200);
    assert.deepEqual(await detail.json(), { client });
    assert.equal(
      (await fetch(endpoint + "/user_missing", { headers: admin })).status,
      404,
    );
    assert.equal(calls, 3);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("provider failures return a generic directory error without leaking the underlying exception", async () => {
  const repository: ClientRepository = {
    async list() {
      throw new Error("sensitive provider data");
    },
    async find() {
      throw new Error("sensitive provider data");
    },
  };
  const service = createClientService(repository, ["user_admin"]);
  await assert.rejects(service.list("user_admin", { page: 1, search: "" }), {
    status: 503,
    message: "Client directory temporarily unavailable",
  });
  await assert.rejects(service.detail("user_admin", client.id), {
    status: 503,
    message: "Client directory temporarily unavailable",
  });
});

test("Clerk SDK directory maps phone-only registration without exposing metadata or inventing email", async () => {
  const user = {
    object: "user",
    id: client.id,
    username: client.username,
    first_name: null,
    last_name: null,
    created_at: Date.parse(client.joined),
    last_active_at: null,
    banned: false,
    locked: false,
    deprovisioned: false,
    primary_email_address_id: null,
    primary_phone_number_id: "idn_phone",
    email_addresses: [],
    phone_numbers: [
      {
        id: "idn_phone",
        phone_number: client.phone,
        verification: { status: "verified", strategy: "phone_code" },
        linked_to: [],
        reserved_for_second_factor: false,
        default_second_factor: false,
      },
    ],
    external_accounts: [],
    private_metadata: { secret: "must-not-leak" },
    unsafe_metadata: { role: "fake-admin" },
  };
  let expectedQuery: URLSearchParams | undefined;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/v1/users/count") {
      res.end(JSON.stringify(1));
    } else if (url.pathname === "/v1/users") {
      expectedQuery = url.searchParams;
      res.end(JSON.stringify([user]));
    } else if (url.pathname === "/v1/users/" + client.id) {
      res.end(JSON.stringify(user));
    } else {
      res.statusCode = 404;
      res.end(
        JSON.stringify({
          errors: [{ code: "resource_not_found", message: "Not found" }],
        }),
      );
    }
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string")
      throw new Error("Missing mock endpoint");
    const repository = createClientRepository(
      createClerkClient({
        apiUrl: `http://127.0.0.1:${addr.port}`,
        secretKey: "sk_test_local_placeholder",
        telemetry: { disabled: true },
      }),
    );
    assert.deepEqual(await repository.list({ page: 1, search: "registered" }), {
      clients: [client],
      total: 1,
      page: 1,
      pageSize: 50,
    });
    assert.equal(expectedQuery?.get("query"), "registered");
    assert.equal(expectedQuery?.get("limit"), "50");
    assert.equal(expectedQuery?.get("order_by"), "-created_at");
    await repository.list({
      page: 2,
      search: "registered",
      sort: "first_name",
      direction: "asc",
    });
    assert.equal(expectedQuery?.get("order_by"), "+first_name");
    assert.equal(expectedQuery?.get("offset"), "50");
    assert.deepEqual(await repository.find(client.id), client);
    assert.equal(await repository.find("user_missing"), null);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
