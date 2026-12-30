import { resolve4 } from "node:dns/promises";
import { request } from "node:https";
import { BlockList } from "node:net";

const blocked = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  blocked.addSubnet(address, bits, "ipv4");

// Only expressly configured public hosts; no redirects, credentials, custom ports,
// cookies or server-side image downloads. Pin the DNS answer used by the socket.
export function createPublicHtmlReader(hosts: readonly string[]) {
  const allowed = new Set(hosts.map((host) => host.toLowerCase()));
  return async (target: string): Promise<string | null> => {
    const url = new URL(target);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !allowed.has(url.hostname) ||
      /(^|\.)facebook\.com$|(^|\.)fb\.com$|(^|\.)instagram\.com$/i.test(
        url.hostname,
      )
    )
      return null;
    const signal = AbortSignal.timeout(5000);
    const addresses = await Promise.race([
      resolve4(url.hostname),
      new Promise<never>((_, reject) =>
        signal.addEventListener(
          "abort",
          () => reject(new Error("DNS timeout")),
          { once: true },
        ),
      ),
    ]);
    if (
      !addresses.length ||
      addresses.some((address) => blocked.check(address, "ipv4"))
    )
      return null;
    const address = addresses[0]!;
    return new Promise<string | null>((resolve, reject) => {
      const req = request(
        url,
        {
          signal,
          family: 4,
          agent: false,
          lookup: (_host, _options, callback) => callback(null, address, 4),
          headers: {
            Accept: "text/html,application/xhtml+xml",
            "User-Agent": "Geaux337 Event Import (authorized sources)",
          },
        },
        (response) => {
          if (
            response.statusCode !== 200 ||
            !/^(text\/html|application\/xhtml\+xml)\b/i.test(
              String(response.headers["content-type"] ?? ""),
            )
          ) {
            response.destroy();
            resolve(null);
            return;
          }
          let bytes = 0;
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 2_000_000) {
              response.destroy();
              resolve(null);
              return;
            }
            chunks.push(chunk);
          });
          response.on("end", () =>
            resolve(Buffer.concat(chunks).toString("utf8")),
          );
          response.on("error", reject);
        },
      );
      req.on("error", reject);
      req.end();
    });
  };
}
