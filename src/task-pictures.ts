const formats = [
  { type: "image/png", extension: "png", header: [137, 80, 78, 71, 13, 10, 26, 10] },
  { type: "image/jpeg", extension: "jpg", header: [255, 216, 255] },
  { type: "image/gif", extension: "gif", header: [71, 73, 70, 56] },
  { type: "image/webp", extension: "webp", header: [82, 73, 70, 70, null, null, null, null, 87, 69, 66, 80] },
];

export const unsupportedPicture = "Paste a PNG, JPEG, GIF or WebP picture.";

export function supportedPicture(type: string): boolean {
  return formats.some(format => format.type === type);
}

export function pictureExtension(data: ArrayBuffer): string | undefined {
  const bytes = new Uint8Array(data);
  return formats.find(({ header }) => header.every((byte, i) => byte === null || bytes[i] === byte))?.extension;
}

export function pictureLimit(sizes: number[]): string | undefined {
  if (sizes.length > 8) return "A task can have up to 8 pictures.";
  if (sizes.some(size => !size)) return "The pasted picture is empty. Copy it again.";
  if (sizes.reduce((total, size) => total + size, 0) > 32 * 1024 * 1024) return "Keep the pictures under 32 MB in total.";
}
