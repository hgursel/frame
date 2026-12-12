export function isPassageUrl(url: string) {
  return /^\/api\/projects\/[a-f0-9-]{36}\/passages\/[a-f0-9]{32}\/\d+\/\d+$/.test(url);
}
