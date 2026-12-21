import dns from "node:dns/promises";
import { isIP } from "node:net";

function isPrivateIPv4(address) {
  const octets = address.split(".").map(Number);
  const [a, b, c] = octets;

  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113);
}

function isPrivateIPv6(address) {
  const value = address.toLowerCase().split("%")[0];

  if (value.startsWith("::ffff:")) {
    const mapped = value.slice("::ffff:".length);
    if (isIP(mapped) === 4) return isPrivateIPv4(mapped);
    const groups = mapped.split(":");
    if (groups.length === 2 && groups.every(group => /^[0-9a-f]{1,4}$/.test(group))) {
      const high = Number.parseInt(groups[0], 16);
      const low = Number.parseInt(groups[1], 16);
      return isPrivateIPv4([
        high >> 8,
        high & 255,
        low >> 8,
        low & 255
      ].join("."));
    }
  }

  return value === "::" ||
    value === "::1" ||
    value.startsWith("fc") ||
    value.startsWith("fd") ||
    /^fe[89ab]/.test(value) ||
    value.startsWith("ff") ||
    value.startsWith("2001:db8:") ||
    value.startsWith("2002:") ||
    value.startsWith("2001:0:") ||
    !/^[23]/.test(value);
}

export function isPrivateAddress(address) {
  const version = isIP(address);
  if (version === 4) return isPrivateIPv4(address);
  if (version === 6) return isPrivateIPv6(address);
  return true;
}

export function hostMatchesAllowlist(hostname, allowedDomains) {
  const host = hostname.toLowerCase().replace(/\.$/, "");

  return allowedDomains.some(domain => {
    const allowed = domain.toLowerCase().replace(/\.$/, "");
    return host === allowed || host.endsWith(`.${allowed}`);
  });
}

export async function assertAllowedUrl(rawUrl, allowedDomains) {
  let url;

  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("URL inválida");
  }

  if (url.protocol !== "https:") {
    throw new Error("A navegação exige HTTPS");
  }

  if (!hostMatchesAllowlist(url.hostname, allowedDomains)) {
    throw new Error(`Domínio não autorizado: ${url.hostname}`);
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const version = isIP(hostname);
  const addresses = version
    ? [{ address: hostname }]
    : await dns.lookup(hostname, { all: true, verbatim: true });

  if (addresses.length === 0 || addresses.some(
    ({ address }) => isPrivateAddress(address)
  )) {
    throw new Error(`Destino privado ou não resolvido: ${url.hostname}`);
  }

  return url;
}

const SECRET_KEY = /(password|passwd|token|secret|authorization|cookie|credential|api[-_]?key)/i;
const SECRET_VALUE = /\bbearer\s+[A-Za-z0-9._~+/-]+=*|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|\b[A-Fa-f0-9]{40,}\b/gi;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const SECRET_QUERY = /([?&](?:access_token|token|key|secret|password|passwd|auth|session|code|credential)=)[^&\s]*/gi;

export function redact(value, key = "") {
  if (SECRET_KEY.test(key)) return "[REDACTED]";

  if (Array.isArray(value)) {
    return value.map(item => redact(item));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([entryKey, entryValue]) => [
        entryKey,
        redact(entryValue, entryKey)
      ])
    );
  }

  if (typeof value === "string") {
    return value
      .replace(SECRET_VALUE, "[REDACTED]")
      .replace(EMAIL, "[REDACTED-EMAIL]")
      .replace(SECRET_QUERY, "$1[REDACTED]");
  }

  return value;
}

export function snapshotTestConfig(config) {
  const snapshot = redact(config);
  snapshot.actions = snapshot.actions.map(action => {
    if (action.type !== "fill") return action;
    if (/^\$\{[A-Z_][A-Z0-9_]*\}$/.test(action.value)) return action;
    return { ...action, value: "[REDACTED]" };
  });
  return snapshot;
}
