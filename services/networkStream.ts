// React Native 0.73's URL implementation does not expose the parsed authority.
// Accept DNS names, IPv4 and bracketed IPv6 literals with optional HTTPS ports.
export function parseHttpsStreamUrl(input: string): string | null {
  const value = input.trim();
  if (/[\s\\\u0000-\u001f\u007f]/u.test(value)) return null;
  const parts = /^https:\/\/(\[[\da-f:.]+\]|[\da-z.-]+)(?::(\d{1,5}))?([/?#].*)?$/i.exec(value);
  if (!parts) return null;

  const [, host, port] = parts;
  if (port && (Number(port) === 0 || Number(port) > 65535)) return null;
  if (host.startsWith("[")) {
    const address = host.slice(1, -1);
    if (!address.includes(":") || address.includes(":::")) return null;
    const halves = address.split("::");
    const groups = halves.flatMap(half => half ? half.split(":") : []);
    if (halves.length > 2 || !groups.every(group => /^[\da-f]{1,4}$/i.test(group))) return null;
    if (halves.length === 1 ? groups.length !== 8 : groups.length >= 8) return null;
  } else {
    const labels = host.replace(/\.$/, "").split(".");
    if (!labels.every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) return null;
    if (labels.length === 4 && labels.every(label => /^\d+$/.test(label)) &&
        labels.some(label => Number(label) > 255)) return null;
  }

  return `https://${value.slice("https://".length).split("#")[0]}`;
}
