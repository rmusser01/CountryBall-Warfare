export const MAX_PICTURE_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_SIDE = 256;

/** Browser-only: fits the picture within 256x256 (never enlarging) and returns a PNG. */
export async function preparePicture(file: Blob): Promise<Blob> {
  if (file.size > MAX_PICTURE_SOURCE_BYTES) throw new Error('That file is too big.');
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error('Not a picture.');
  }
  try {
    const scale = Math.min(1, MAX_SIDE / bmp.width, MAX_SIDE / bmp.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) throw new Error('Not a picture.');
    return blob;
  } finally {
    bmp.close();
  }
}
