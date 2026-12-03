export interface Address {
  host: string
  port: number
}

/** Aceita `porta` ou `host:porta`; sem host, usa 127.0.0.1. */
export function parseAddress(text: string): Address | undefined {
  const parts = text.split(':')
  const host = parts.length === 1 ? '127.0.0.1' : parts[0]
  const port = Number(parts.length === 1 ? parts[0] : parts[1])
  if (parts.length > 2 || !host || !Number.isInteger(port) || port < 1 || port > 65535) return
  return { host, port }
}

/** Lista separada por vírgulas; `undefined` se algum item for inválido. */
export function parseAddressList(text: string): Address[] | undefined {
  const addresses = text.split(',').map(parseAddress)
  return addresses.every((address) => address !== undefined) ? addresses : undefined
}

export function formatAddress(address: Address): string {
  return `${address.host}:${address.port}`
}
