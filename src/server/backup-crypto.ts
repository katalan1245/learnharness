/**
 * Encryption for backups that leave the server (docs/backups.md).
 *
 * File layout (".lhbk"):
 *   "LHBK1\n"      6-byte magic
 *   salt           16 bytes, for scrypt
 *   iv             12 bytes
 *   ciphertext     the backup zip, AES-256-GCM
 *   tag            16 bytes, GCM authentication tag
 *
 * The key is scrypt(passphrase, salt) with N=2^15, r=8, p=1. Both directions
 * stream, so a large backup is never held in memory. scripts/decrypt-backup.mjs
 * reads the same format without the server's code.
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import fs from "node:fs";
import { pipeline } from "node:stream/promises";

export const ENCRYPTED_MAGIC = Buffer.from("LHBK1\n", "ascii");
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = ENCRYPTED_MAGIC.length + SALT_BYTES + IV_BYTES;
export const ENCRYPTED_SUFFIX = ".lhbk";

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		scrypt(passphrase, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key));
	});
}

/** Writes `to` as the encrypted form of `from` (a path, or a file already open for reading, which is closed after). */
export async function encryptFile(from: string | { fd: number }, to: string, passphrase: string): Promise<void> {
	if (!passphrase) throw new Error("No passphrase.");
	const salt = randomBytes(SALT_BYTES);
	const iv = randomBytes(IV_BYTES);
	const cipher = createCipheriv("aes-256-gcm", await deriveKey(passphrase, salt), iv);
	const out = fs.createWriteStream(/* turbopackIgnore: true */ to, { flags: "wx", mode: 0o600 });
	out.write(Buffer.concat([ENCRYPTED_MAGIC, salt, iv]));
	const input = typeof from === "string" ? fs.createReadStream(/* turbopackIgnore: true */ from) : fs.createReadStream("", { fd: from.fd, autoClose: true });
	await pipeline(input, cipher, out, { end: false });
	await new Promise<void>((resolve, reject) => out.end(cipher.getAuthTag(), (error?: Error | null) => error ? reject(error) : resolve()));
}

export class DecryptError extends Error {}

/** Writes `to` as the decrypted form of `from`; a wrong passphrase or a
 *  changed byte is a DecryptError, and `to` is removed. */
export async function decryptFile(from: string, to: string, passphrase: string): Promise<void> {
	const size = fs.statSync(/* turbopackIgnore: true */ from).size;
	if (size < HEADER_BYTES + TAG_BYTES) throw new DecryptError("Not an encrypted LearnHarness backup.");
	const fd = fs.openSync(/* turbopackIgnore: true */ from, "r");
	const header = Buffer.alloc(HEADER_BYTES);
	const tag = Buffer.alloc(TAG_BYTES);
	try {
		fs.readSync(fd, header, 0, HEADER_BYTES, 0);
		fs.readSync(fd, tag, 0, TAG_BYTES, size - TAG_BYTES);
	} finally {
		fs.closeSync(fd);
	}
	if (!header.subarray(0, ENCRYPTED_MAGIC.length).equals(ENCRYPTED_MAGIC)) throw new DecryptError("Not an encrypted LearnHarness backup.");
	const salt = header.subarray(ENCRYPTED_MAGIC.length, ENCRYPTED_MAGIC.length + SALT_BYTES);
	const iv = header.subarray(ENCRYPTED_MAGIC.length + SALT_BYTES);
	const decipher = createDecipheriv("aes-256-gcm", await deriveKey(passphrase, salt), iv);
	decipher.setAuthTag(tag);
	try {
		await pipeline(
			fs.createReadStream(/* turbopackIgnore: true */ from, { start: HEADER_BYTES, end: size - TAG_BYTES - 1 }),
			decipher,
			fs.createWriteStream(/* turbopackIgnore: true */ to, { flags: "wx", mode: 0o600 }),
		);
	} catch {
		fs.rmSync(/* turbopackIgnore: true */ to, { force: true });
		throw new DecryptError("Wrong passphrase, or the file is damaged.");
	}
}
