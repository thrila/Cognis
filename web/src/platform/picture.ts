// A chosen picture, made ready to send: cropped to a square, drawn small and saved as a JPEG in
// the browser, so the file itself, with whatever a camera wrote into it, is never sent.

const SIDE = 384;
const MOST_BYTES = 60_000;

async function encoded(canvas: HTMLCanvasElement): Promise<Blob | null> {
  for (const quality of [0.88, 0.75, 0.6, 0.4]) {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
    if (blob !== null && blob.size <= MOST_BYTES) return blob;
  }
  return null;
}

/** The picture as base64, or null when the browser cannot read the file as one. */
export async function squarePicture(file: Blob): Promise<string | null> {
  try {
    const image = await createImageBitmap(file);
    const side = Math.min(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.min(SIDE, side);
    const g = canvas.getContext("2d");
    if (g === null) return null;
    // A JPEG has no see-through parts: those go to the page's own black.
    g.fillStyle = "#08090a";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.imageSmoothingQuality = "high";
    g.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    image.close();
    const blob = await encoded(canvas);
    if (blob === null) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
  } catch {
    return null;
  }
}
