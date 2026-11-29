// Browser only: shrinks a phone photo to a web-friendly JPEG before upload.
// Drawing the picture afresh also drops the details a camera hides in the file.

/** The photo as a JPEG no more than 1600 pixels on its long side. Falls back to the file as it came. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
    if (blob) return blob;
  } catch {
    /* fall back to the original file */
  }
  return file;
}
