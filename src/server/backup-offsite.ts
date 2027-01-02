/**
 * Off-site copies of the daily backup (docs/backups.md): an upload to any
 * S3-compatible storage (Backblaze B2, Cloudflare R2, AWS S3, MinIO…).
 *
 * Configured only by the server's environment, never in the repo:
 *   LH_BACKUP_S3_ENDPOINT    e.g. https://s3.us-west-004.backblazeb2.com (or any S3 endpoint)
 *   LH_BACKUP_S3_BUCKET      bucket name
 *   LH_BACKUP_S3_ACCESS_KEY_ID / LH_BACKUP_S3_SECRET_ACCESS_KEY
 *   LH_BACKUP_S3_REGION      optional: read from a B2 endpoint, else "auto" (R2); e.g. "us-east-1" for AWS
 *   LH_BACKUP_PREFIX         optional key prefix, e.g. "users/<id>/" per account
 *   LH_BACKUP_PASSPHRASE     required: off-site copies are always encrypted
 *   LH_BACKUP_OFFSITE_KEEP   copies kept there per account, default 14 (older ones are deleted)
 *
 * Requests are path-style (endpoint/bucket/key) and signed with AWS
 * Signature Version 4 with an unsigned payload, so the file streams from disk.
 */
import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";

type Env = Record<string, string | undefined>;

export interface OffsiteConfig {
	endpoint: URL;
	bucket: string;
	accessKeyId: string;
	secretAccessKey: string;
	region: string;
	prefix: string;
	passphrase: string;
}

/** The off-site settings, null when none are set, or a string saying what is missing. */
export function offsiteConfig(env: Env = process.env): OffsiteConfig | string | null {
	const endpoint = env.LH_BACKUP_S3_ENDPOINT?.trim();
	const bucket = env.LH_BACKUP_S3_BUCKET?.trim();
	const accessKeyId = env.LH_BACKUP_S3_ACCESS_KEY_ID?.trim();
	const secretAccessKey = env.LH_BACKUP_S3_SECRET_ACCESS_KEY?.trim();
	if (!endpoint && !bucket && !accessKeyId && !secretAccessKey) return null;
	const missing = [
		!endpoint && "LH_BACKUP_S3_ENDPOINT",
		!bucket && "LH_BACKUP_S3_BUCKET",
		!accessKeyId && "LH_BACKUP_S3_ACCESS_KEY_ID",
		!secretAccessKey && "LH_BACKUP_S3_SECRET_ACCESS_KEY",
		!env.LH_BACKUP_PASSPHRASE && "LH_BACKUP_PASSPHRASE",
	].filter(Boolean);
	if (missing.length) return `Off-site backup is half set up: ${missing.join(", ")} missing.`;
	let url: URL;
	try { url = new URL(endpoint!); } catch { return "LH_BACKUP_S3_ENDPOINT is not a URL."; }
	const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
	if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return "LH_BACKUP_S3_ENDPOINT must start with https://.";
	let prefix = env.LH_BACKUP_PREFIX?.trim() ?? "";
	prefix = prefix.replace(/^\/+/, "");
	if (prefix && !prefix.endsWith("/")) prefix += "/";
	if (prefix.split("/").some((part) => part === "." || part === "..")) return "LH_BACKUP_PREFIX may not contain . or .. parts.";
	return {
		endpoint: url,
		bucket: bucket!,
		accessKeyId: accessKeyId!,
		secretAccessKey: secretAccessKey!,
		// Backblaze B2 names its region in the endpoint (s3.us-west-004.backblazeb2.com).
		region: env.LH_BACKUP_S3_REGION?.trim() || /^s3\.([a-z0-9-]+)\.backblazeb2\.com$/.exec(url.hostname)?.[1] || "auto",
		prefix,
		passphrase: env.LH_BACKUP_PASSPHRASE!,
	};
}

// ─── Signature Version 4 ────────────────────────────────────────────────────

const sha256Hex = (data: string) => createHash("sha256").update(data, "utf8").digest("hex");
const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data, "utf8").digest();

/** RFC 3986 encoding as S3 expects, with "/" kept. */
export function s3Encode(value: string): string {
	return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%2F/g, "/");
}

export interface SignInput {
	method: string;
	host: string;
	/** Already encoded path, e.g. /bucket/key. */
	path: string;
	query?: string;
	headers: Record<string, string>;
	payloadHash: string;
	accessKeyId: string;
	secretAccessKey: string;
	region: string;
	/** YYYYMMDDTHHMMSSZ */
	amzDate: string;
}

/** The Authorization header value for the request (all given headers are signed). */
export function signV4(input: SignInput): string {
	const headers: Record<string, string> = { host: input.host };
	for (const [name, value] of Object.entries(input.headers)) headers[name.toLowerCase()] = value.trim().replace(/\s+/g, " ");
	const names = Object.keys(headers).sort();
	const canonical = [
		input.method,
		input.path,
		input.query ?? "",
		names.map((name) => `${name}:${headers[name]}\n`).join(""),
		names.join(";"),
		input.payloadHash,
	].join("\n");
	const day = input.amzDate.slice(0, 8);
	const scope = `${day}/${input.region}/s3/aws4_request`;
	const toSign = ["AWS4-HMAC-SHA256", input.amzDate, scope, sha256Hex(canonical)].join("\n");
	const key = hmac(hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, day), input.region), "s3"), "aws4_request");
	const signature = createHmac("sha256", key).update(toSign, "utf8").digest("hex");
	return `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`;
}

const amzDateOf = (now: Date) => now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

const queryEncode = (value: string) => s3Encode(value).replace(/\//g, "%2F");

interface StorageRequest {
	method: "PUT" | "GET" | "DELETE";
	key?: string;
	query?: Record<string, string>;
	file?: string;
	now?: Date;
}

/** One signed request to the bucket; resolves with the response body. */
function storageRequest(config: OffsiteConfig, spec: StorageRequest): Promise<string> {
	const basePath = config.endpoint.pathname.replace(/\/+$/, "");
	const objectPath = `${basePath}/${s3Encode(config.bucket)}${spec.key === undefined ? "" : `/${s3Encode(spec.key)}`}`;
	const query = Object.keys(spec.query ?? {}).sort().map((name) => `${queryEncode(name)}=${queryEncode(spec.query![name]!)}`).join("&");
	const amzDate = amzDateOf(spec.now ?? new Date());
	const signed: Record<string, string> = { "x-amz-content-sha256": "UNSIGNED-PAYLOAD", "x-amz-date": amzDate };
	if (spec.file) {
		signed["content-length"] = String(fs.statSync(/* turbopackIgnore: true */ spec.file).size);
		signed["content-type"] = "application/octet-stream";
	}
	const authorization = signV4({
		method: spec.method, host: config.endpoint.host, path: objectPath, query, headers: signed,
		payloadHash: "UNSIGNED-PAYLOAD", accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey,
		region: config.region, amzDate,
	});
	const transport = config.endpoint.protocol === "https:" ? https : http;
	return new Promise<string>((resolve, reject) => {
		const request = transport.request({
			method: spec.method,
			hostname: config.endpoint.hostname,
			port: config.endpoint.port || undefined,
			path: query ? `${objectPath}?${query}` : objectPath,
			headers: { ...signed, authorization },
			timeout: 10 * 60_000,
		}, (response) => {
			let body = "";
			response.setEncoding("utf8");
			response.on("data", (chunk: string) => { if (body.length < 1_000_000) body += chunk; });
			response.on("end", () => {
				const status = response.statusCode ?? 0;
				if (status >= 200 && status < 300) resolve(body);
				else {
					const code = /<Code>([^<]{1,80})<\/Code>/.exec(body)?.[1];
					reject(new Error(`Storage answered ${status}${code ? ` (${code})` : ""}.`));
				}
			});
		});
		request.on("timeout", () => request.destroy(new Error("timed out")));
		request.on("error", (error) => reject(new Error(`Storage request failed: ${error.message}`)));
		if (spec.file) fs.createReadStream(/* turbopackIgnore: true */ spec.file).on("error", (error) => request.destroy(error)).pipe(request);
		else request.end();
	});
}

/** Uploads a file to <prefix><name>. Resolves with the object key. */
export async function uploadOffsite(config: OffsiteConfig, file: string, name: string, now = new Date()): Promise<string> {
	const key = `${config.prefix}${name}`;
	await storageRequest(config, { method: "PUT", key, file, now });
	return key;
}

const OFFSITE_NAME = /^learnharness-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z-(daily|manual|before-restore)\.zip\.lhbk$/;

/** Backup names directly under the prefix (not other accounts' folders below it). */
export async function listOffsite(config: OffsiteConfig, pattern: RegExp = OFFSITE_NAME): Promise<string[]> {
	const names: string[] = [];
	let token: string | undefined;
	for (let page = 0; page < 50; page++) {
		const query: Record<string, string> = { "list-type": "2", delimiter: "/", prefix: config.prefix };
		if (token) query["continuation-token"] = token;
		const xml = await storageRequest(config, { method: "GET", query });
		for (const match of xml.matchAll(/<Contents>[\s\S]*?<Key>([^<]*)<\/Key>[\s\S]*?<\/Contents>/g)) {
			const key = match[1]!.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
			const name = key.slice(config.prefix.length);
			if (key.startsWith(config.prefix) && pattern.test(name)) names.push(name);
		}
		token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] : undefined;
		if (!token) break;
	}
	return names.sort();
}

/** Deletes the oldest off-site copies beyond `keep`. Returns the deleted names. */
export async function pruneOffsite(config: OffsiteConfig, keep: number, pattern?: RegExp): Promise<string[]> {
	const names = await listOffsite(config, pattern);
	const old = names.slice(0, Math.max(0, names.length - Math.max(1, keep)));
	for (const name of old) await storageRequest(config, { method: "DELETE", key: `${config.prefix}${name}` });
	return old;
}
