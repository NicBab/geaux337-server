import sharp from "sharp";

export const imageWidths = [320, 800, 1600] as const;
export type ImageWidth = (typeof imageWidths)[number];
export type ImageVariant = { width: ImageWidth; data: Buffer };
export const maxImageBytes = 10 * 1024 * 1024;
const maxPixels = 24_000_000;

export class InvalidImageError extends Error {}

export async function optimizeImage(bytes: Buffer) {
  if (!bytes.length || bytes.length > maxImageBytes)
    throw new InvalidImageError("Choose an image up to 10 MB.");
  try {
    // Check the claimed format against the actual file signature before invoking a decoder.
    const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const png = bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const webp =
      bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP";
    if (!jpeg && !png && !webp)
      throw new InvalidImageError("Choose a JPEG, PNG or WebP image.");
    const source = sharp(bytes, {
      limitInputPixels: maxPixels,
      failOn: "warning",
      pages: 1,
    });
    const metadata = await source.metadata();
    if (
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > maxPixels ||
      (metadata.pages ?? 1) > 1 ||
      !["jpeg", "png", "webp"].includes(metadata.format ?? "")
    )
      throw new InvalidImageError(
        "Choose a single-frame image under 24 megapixels.",
      );
    const variants: ImageVariant[] = [];
    for (const width of imageWidths) {
      const data = await source
        .clone()
        .autoOrient()
        .resize({
          width,
          height: width,
          fit: "inside",
          withoutEnlargement: true,
        })
        .toColourspace("srgb")
        .webp({ quality: 82 })
        .toBuffer();
      variants.push({ width, data });
    }
    return {
      variants,
      width: metadata.autoOrient.width,
      height: metadata.autoOrient.height,
      bytes: variants.reduce((n, v) => n + v.data.length, 0),
    };
  } catch (error) {
    if (error instanceof InvalidImageError) throw error;
    throw new InvalidImageError(
      "Unable to read this image. Choose a valid JPEG, PNG or WebP under 24 megapixels.",
    );
  }
}
