/**
 * Prints an LH_PASSWORD_HASH value for cloud mode (LH_CLOUD=1).
 * Usage: npm run cloud:hash-password   (prompts, input hidden)
 * Same format as src/server/cloud-auth.ts hashPassword: scrypt:N:r:p:salt:hash
 */
import { randomBytes, scrypt } from "node:crypto";
import readline from "node:readline";

const N = 1 << 15, r = 8, p = 1, keyLength = 32;

function ask(question) {
	return new Promise((resolve) => {
		const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
		// Hide typed characters.
		rl._writeToOutput = (text) => { if (text.includes(question)) process.stdout.write(text); };
		rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
	});
}

const password = process.stdin.isTTY ? await ask("New LearnHarness password: ") : (await new Promise((resolve) => {
	let data = "";
	process.stdin.on("data", (chunk) => { data += chunk; });
	process.stdin.on("end", () => resolve(data.replace(/\r?\n$/, "")));
}));
if (process.stdin.isTTY) {
	const again = await ask("Repeat password: ");
	if (again !== password) { console.error("Passwords do not match."); process.exit(1); }
}
if (!password || password.length < 8) { console.error("Use at least 8 characters."); process.exit(1); }

const salt = randomBytes(16);
const key = await new Promise((resolve, reject) => scrypt(password, salt, keyLength, { N, r, p, maxmem: 128 * N * r * 2 }, (error, value) => error ? reject(error) : resolve(value)));
console.log(`\nLH_PASSWORD_HASH=scrypt:${N}:${r}:${p}:${salt.toString("base64")}:${key.toString("base64")}`);
console.log(`LH_SESSION_SECRET=${randomBytes(32).toString("hex")}   # new random value; keep it secret`);
