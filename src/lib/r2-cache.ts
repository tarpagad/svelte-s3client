import type { ConnectionInfo } from "$lib/types";

const R2_DEV_SUFFIX = ".r2.dev";

/**
 * The r2.dev development domain is not cached (and is rate-limited), so
 * cache purges only make sense for a custom domain attached to the bucket.
 */
export function isR2DevPublicUrl(publicUrl?: string | null): boolean {
	if (!publicUrl) return false;
	try {
		return new URL(publicUrl).hostname.toLowerCase().endsWith(R2_DEV_SUFFIX);
	} catch {
		return false;
	}
}

export function canPurgeR2Cache(
	connection: Pick<
		ConnectionInfo,
		"type" | "publicUrl" | "cfZoneId" | "hasCfApiToken"
	>,
): boolean {
	return (
		connection.type === "r2" &&
		!!connection.cfZoneId &&
		connection.hasCfApiToken &&
		!!connection.publicUrl &&
		!isR2DevPublicUrl(connection.publicUrl)
	);
}

export function buildR2CachePurgeEndpoint(zoneId: string): string {
	return `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/purge_cache`;
}
