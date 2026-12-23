import { Readable } from "node:stream";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";

export type R2Storage = {
  publicBaseUrl: string;
  putPrivate: (key: string, data: Buffer) => Promise<void>;
  getPrivate: (key: string) => Promise<Buffer>;
  copyToPublic: (source: string, target: string) => Promise<void>;
  deletePrivate: (key: string) => Promise<void>;
  deletePublic: (key: string) => Promise<void>;
};

export function createR2Storage(config: {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  privateBucket: string;
  publicBucket: string;
  publicBaseUrl: string;
}): R2Storage {
  const client = new S3Client({
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    region: "auto",
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 2,
  });
  const timeout = () => ({ abortSignal: AbortSignal.timeout(15000) });
  return {
    publicBaseUrl: config.publicBaseUrl.replace(/\/$/, ""),
    async putPrivate(key, data) {
      await client.send(
        new PutObjectCommand({
          Bucket: config.privateBucket,
          Key: key,
          Body: data,
          ContentType: "image/webp",
          CacheControl: "private, no-store",
        }),
        timeout(),
      );
    },
    async getPrivate(key) {
      const result = await client.send(
        new GetObjectCommand({ Bucket: config.privateBucket, Key: key }),
        timeout(),
      );
      if (
        !result.Body ||
        !result.ContentLength ||
        result.ContentLength > 2 * 1024 * 1024
      ) {
        if (result.Body instanceof Readable) result.Body.destroy();
        throw new Error("Invalid stored preview");
      }
      return Buffer.from(await result.Body.transformToByteArray());
    },
    async copyToPublic(source, target) {
      await client.send(
        new CopyObjectCommand({
          Bucket: config.publicBucket,
          Key: target,
          CopySource: [config.privateBucket, ...source.split("/")]
            .map(encodeURIComponent)
            .join("/"),
          MetadataDirective: "REPLACE",
          ContentType: "image/webp",
          CacheControl: "public, max-age=300",
        }),
        timeout(),
      );
    },
    async deletePrivate(key) {
      await client.send(
        new DeleteObjectCommand({ Bucket: config.privateBucket, Key: key }),
        timeout(),
      );
    },
    async deletePublic(key) {
      await client.send(
        new DeleteObjectCommand({ Bucket: config.publicBucket, Key: key }),
        timeout(),
      );
    },
  };
}
