import { decrypt, encrypt } from "$lib/encryption";
import { dev } from "$app/environment";
import { validateEncryptionKey } from "$lib/utils";
import {
	CONNECTIONS_COOKIE_NAME,
	KEY_COOKIE_NAME,
	LEGACY_CONNECTIONS_COOKIE_NAME,
	LEGACY_KEY_COOKIE_NAME,
	readCookie,
	secretCookieOptions,
	type ServerContext,
} from "./context";
import { readConnections, writeConnections, resolveEncryptionKey, type StoredConnection } from "./connections";

const KEY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365 * 10; // 10 years

function keyCookieOptions() {
	return secretCookieOptions(KEY_COOKIE_MAX_AGE);
}

export async function setEncryptionKey(
	ctx: ServerContext,
	key: string,
): Promise<{ success?: boolean; error?: string }> {
	const keyError = validateEncryptionKey(key);
	if (keyError) return { error: keyError };

	const connectionsCookie = readCookie(
		ctx.cookies,
		CONNECTIONS_COOKIE_NAME,
		LEGACY_CONNECTIONS_COOKIE_NAME,
	);

	if (!connectionsCookie) {
		// No stored data — the key cookie is safe to set directly.
		ctx.cookies.set(KEY_COOKIE_NAME, key, keyCookieOptions());
		return { success: true };
	}

	// Data exists: it is encrypted under the current key (visitor key,
	// legacy env key, or dev default). Setting a new key without migrating
	// would strand it, so treat "set" as a full rotation of existing data.
	return changeEncryptionKey(ctx, "", key);
}

export async function getEncryptionKeyStatus(ctx: ServerContext): Promise<{
	hasCookieKey: boolean;
	hasEnvKey: boolean;
}> {
	const keyCookie = readCookie(
		ctx.cookies,
		KEY_COOKIE_NAME,
		LEGACY_KEY_COOKIE_NAME,
	);
	return {
		hasCookieKey: !!keyCookie,
		hasEnvKey: !!ctx.envKey,
	};
}

/**
 * Removes the visitor's key cookie — only safe when no data would be
 * stranded. Data encrypted under the legacy env key (or the dev default)
 * stays readable without the cookie, so removal is allowed in those
 * cases; otherwise refuse while connections exist.
 */
export async function removeEncryptionKey(
	ctx: ServerContext,
): Promise<{ success?: boolean; error?: string }> {
	const keyCookie = readCookie(
		ctx.cookies,
		KEY_COOKIE_NAME,
		LEGACY_KEY_COOKIE_NAME,
	);
	const existing = await readConnections(ctx);
	const hasConnections = existing.length > 0;

	// Data exists and nothing but this cookie key can read it → refuse.
	if (
		hasConnections &&
		keyCookie &&
		!ctx.envKey &&
		!dev // dev fallback key still decrypts without the cookie
	) {
		return {
			error:
				"Cannot remove the encryption key while connections exist that only it can decrypt. Delete the connections first.",
		};
	}

	// Deletion of a __Host- prefixed cookie must itself carry the Secure
	// attribute (prefix rules apply to every Set-Cookie, including
	// Max-Age=0), otherwise browsers reject it and the cookie survives.
	ctx.cookies.delete(KEY_COOKIE_NAME, secretCookieOptions(0));
	ctx.cookies.delete(LEGACY_KEY_COOKIE_NAME, { path: "/" });

	// A stale connections cookie with no readable key behind it (e.g. left
	// over from a wiped jar or a failed rotation) would keep resurfacing as
	// undecryptable junk — clear it in the same pass. Unreadable data never
	// blocks removal here: readConnections returned nothing for it.
	ctx.cookies.delete(CONNECTIONS_COOKIE_NAME, secretCookieOptions(0));
	ctx.cookies.delete(LEGACY_CONNECTIONS_COOKIE_NAME, { path: "/" });
	return { success: true };
}

export async function changeEncryptionKey(
	ctx: ServerContext,
	currentKey: string,
	newKey: string,
): Promise<{ success?: boolean; error?: string }> {
	const keyError = validateEncryptionKey(newKey);
	if (keyError) return { error: keyError };

	const connectionsCookie = readCookie(
		ctx.cookies,
		CONNECTIONS_COOKIE_NAME,
		LEGACY_CONNECTIONS_COOKIE_NAME,
	);

	if (!connectionsCookie) {
		ctx.cookies.set(KEY_COOKIE_NAME, newKey, keyCookieOptions());
		return { success: true };
	}

	// Resolve the key the data is currently encrypted under: the supplied
	// currentKey first, then the normal read chain (visitor key cookie →
	// legacy env key → dev default). Empty currentKey is legitimate for
	// legacy data that never had a user-chosen key.
	let oldKey: string | null = null;
	if (currentKey) {
		oldKey = currentKey;
	} else {
		try {
			oldKey = await resolveEncryptionKey(ctx);
		} catch {
			return {
				error:
					"No encryption key available to decrypt the existing connections.",
			};
		}
	}

	const connections = await readConnections(ctx, oldKey);

	if (connections.length === 0) {
		// The cookie exists but yielded nothing: it either decrypted to an
		// empty list (fine) or failed to decrypt (wrong key). Distinguish
		// by decrypting directly.
		const parsed = await decrypt(connectionsCookie, oldKey);
		if (parsed === null) {
			return {
				error:
					"Failed to decrypt connections with the current key. Please verify it is correct.",
			};
		}
	}

	// Atomic migration: decrypt every inner credential blob BEFORE writing
	// anything. Aborting here (instead of keeping undecryptable entries)
	// guarantees the data is never left encrypted under a mix of keys.
	const migrated: StoredConnection[] = [];
	for (const conn of connections) {
		const inner = await decrypt(conn.encryptedCredentials, oldKey);
		if (inner === null) {
			return {
				error: `Failed to decrypt credentials for connection "${conn.name}". Key change aborted; nothing was modified.`,
			};
		}

		let encryptedCfApiToken = conn.encryptedCfApiToken ?? null;
		if (encryptedCfApiToken) {
			const token = await decrypt(encryptedCfApiToken, oldKey);
			if (token === null) {
				return {
					error: `Failed to decrypt cache purge token for connection "${conn.name}". Key change aborted; nothing was modified.`,
				};
			}
			encryptedCfApiToken = await encrypt(token, newKey);
		}

		migrated.push({
			...conn,
			encryptedCredentials: await encrypt(inner, newKey),
			encryptedCfApiToken,
		});
	}

	// Both Set-Cookie headers (data + key) are emitted together with the
	// response, so the data and its key change atomically.
	await writeConnections(ctx, migrated, newKey);
	ctx.cookies.set(KEY_COOKIE_NAME, newKey, keyCookieOptions());

	return { success: true };
}
