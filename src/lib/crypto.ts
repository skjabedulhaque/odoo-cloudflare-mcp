function decodeBase64(value: string): Uint8Array {
  const raw = atob(value);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function encodeBase64(value: Uint8Array): string {
  let raw = "";
  for (const byte of value) raw += String.fromCharCode(byte);
  return btoa(raw);
}

function parseEncryptionKey(material: string): Uint8Array<ArrayBuffer> {
  const normalized = material.trim();
  if (!/^[a-fA-F0-9]{64}$/.test(normalized)) {
    throw new Error("CREDENTIAL_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes).");
  }
  const bytes = new ArrayBuffer(32);
  const view = new Uint8Array(bytes);
  normalized.match(/.{2}/g)!.forEach((byte, index) => {
    view[index] = parseInt(byte, 16);
  });
  return view;
}

async function importAesKey(material: string, usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", parseEncryptionKey(material), "AES-GCM", false, usage);
}

/**
 * AES-256-GCM encryption. Each ciphertext has a fresh 96-bit nonce prepended.
 * The encryption key belongs in a Worker Secret, never in D1 or source control.
 */
export async function encryptSecret(plaintext: string, keyMaterial: string): Promise<string> {
  const key = await importAesKey(keyMaterial, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const clear = new TextEncoder().encode(plaintext);
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, clear));
  const packed = new Uint8Array(iv.length + encrypted.length);
  packed.set(iv, 0);
  packed.set(encrypted, iv.length);
  return encodeBase64(packed);
}

export async function decryptSecret(ciphertext: string, keyMaterial: string): Promise<string> {
  const packed = decodeBase64(ciphertext);
  if (packed.length < 29) throw new Error("Credential ciphertext is malformed.");
  const iv = packed.slice(0, 12);
  const encrypted = packed.slice(12);
  const key = await importAesKey(keyMaterial, ["decrypt"]);
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, encrypted);
  return new TextDecoder().decode(clear);
}
