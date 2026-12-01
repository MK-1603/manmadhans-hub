import dns from 'dns/promises';
import net from 'net';

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = ipRaw.trim().toLowerCase();

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (ip.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(ip.slice(7));
  }

  if (net.isIPv4(ip)) {
    const val = ipv4ToInt(ip);
    if (val === null) return true;

    const inRange = (cidrBase: string, maskBits: number) => {
      const base = ipv4ToInt(cidrBase)!;
      const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
      return (val & mask) === (base & mask);
    };

    return (
      inRange('0.0.0.0', 8) ||       // "This" network
      inRange('10.0.0.0', 8) ||      // RFC1918
      inRange('100.64.0.0', 10) ||   // CGNAT
      inRange('127.0.0.0', 8) ||     // Loopback
      inRange('169.254.0.0', 16) ||  // Link-local / Cloud metadata
      inRange('172.16.0.0', 12) ||   // RFC1918
      inRange('192.0.0.0', 24) ||    // IETF protocol
      inRange('192.0.2.0', 24) ||    // TEST-NET-1
      inRange('192.168.0.0', 16) ||  // RFC1918
      inRange('198.18.0.0', 15) ||   // Benchmarking
      inRange('198.51.100.0', 24) || // TEST-NET-2
      inRange('203.0.113.0', 24) ||  // TEST-NET-3
      inRange('224.0.0.0', 4) ||     // Multicast
      inRange('240.0.0.0', 4)        // Reserved
    );
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb') || ip.startsWith('ff')) {
      return true;
    }
    return false;
  }

  return true;
}

export async function validateExternalProxyUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid target URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP/HTTPS targets are permitted');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Target destination is restricted');
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Target IP address is restricted');
    }
    return parsed;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Target hostname could not be resolved');
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Resolved destination IP is restricted');
    }
  }

  return parsed;
}
