import { describe, expect, it } from "vitest";
import {
	buildR2CachePurgeEndpoint,
	canPurgeR2Cache,
	isR2DevPublicUrl,
} from "./r2-cache";

const base = {
	type: "r2" as const,
	publicUrl: "https://cdn.example.com",
	cfZoneId: "0123456789abcdef0123456789abcdef",
	hasCfApiToken: true,
};

describe("isR2DevPublicUrl", () => {
	it("detects r2.dev hosts", () => {
		expect(isR2DevPublicUrl("https://pub-abc123.r2.dev")).toBe(true);
		expect(isR2DevPublicUrl("https://pub-abc123.r2.dev/")).toBe(true);
	});

	it("accepts custom domains", () => {
		expect(isR2DevPublicUrl("https://cdn.example.com")).toBe(false);
		expect(isR2DevPublicUrl("https://r2.example.com")).toBe(false);
	});

	it("handles missing or malformed urls", () => {
		expect(isR2DevPublicUrl(null)).toBe(false);
		expect(isR2DevPublicUrl("")).toBe(false);
		expect(isR2DevPublicUrl("not a url")).toBe(false);
	});
});

describe("canPurgeR2Cache", () => {
	it("requires r2, zone id, token, and a custom-domain public url", () => {
		expect(canPurgeR2Cache(base)).toBe(true);
		expect(canPurgeR2Cache({ ...base, type: "s3" })).toBe(false);
		expect(canPurgeR2Cache({ ...base, cfZoneId: null })).toBe(false);
		expect(canPurgeR2Cache({ ...base, hasCfApiToken: false })).toBe(false);
		expect(canPurgeR2Cache({ ...base, publicUrl: null })).toBe(false);
		expect(
			canPurgeR2Cache({ ...base, publicUrl: "https://pub-abc.r2.dev" }),
		).toBe(false);
	});
});

describe("buildR2CachePurgeEndpoint", () => {
	it("builds the zone purge_cache endpoint", () => {
		expect(buildR2CachePurgeEndpoint("abc-123")).toBe(
			"https://api.cloudflare.com/client/v4/zones/abc-123/purge_cache",
		);
	});
});
