/** Whether `host` (a page's hostname, or a Host header with its port) is this machine or one on its own network. */
export function isLocalHost(host: string): boolean {
  const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  return name === "localhost" || name === "::1" || /^(127|10)(\.\d{1,3}){3}$/.test(name) || /^192\.168(\.\d{1,3}){2}$/.test(name) || /^172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}$/.test(name);
}
