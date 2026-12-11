export function startBrowserDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  startBrowserDownloadFromUrl(objectUrl, filename);
  URL.revokeObjectURL(objectUrl);
}

export function startBrowserDownloadFromUrl(
  url: string,
  filename?: string
): void {
  const link = document.createElement("a");
  link.href = url;
  if (filename !== undefined) {
    link.download = filename;
  }

  document.body.appendChild(link);
  link.click();
  link.remove();
}
