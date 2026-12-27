// Ключ открытого видео в плеере — адрес, с которого его играют (asset-URL или loopback с
// токеном), а не путь. Наружу и в модули идёт только путь; нет пути — null, а не адрес.
export function mediaFsPath(mediaKey: string | null | undefined): string | null {
  if (!mediaKey || mediaKey.startsWith("blob:")) return null;
  if (!mediaKey.includes("://")) return mediaKey;
  try {
    const url = new URL(mediaKey);
    if (url.protocol === "asset:" || url.hostname === "asset.localhost") return decodeURIComponent(url.pathname.slice(1)) || null;
    if (url.hostname === "127.0.0.1" && url.pathname === "/media") return url.searchParams.get("p") || null;
  } catch {
    return null;
  }
  return null;
}
