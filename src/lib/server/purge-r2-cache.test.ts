import { beforeEach, describe, expect, it, vi } from "vitest";

const getDecryptedConnection = vi.fn();

vi.mock("./connections", () => ({
	getDecryptedConnection: (...args: unknown[]) => getDecryptedConnection(...args),
}));

import { purgeR2Cache } from "./s3";

const ctx = {} as Parameters<typeof purgeR2Cache>[0];

const connection = {
	id: "c1",
	name: "r2",
	type: "r2" as const,
	region: "auto",
	endpoint: "https://acc.r2.cloudflarestorage.com",
	bucket: null,
	publicUrl: "https://cdn.example.com",
	cfZoneId: "zone123",
	hasCfApiToken: true,
	accessKeyId: "ak",
	secretAccessKey: "sk",
	cfApiToken: "tok",
};

function jsonResponse(status: number, body: unknown) {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: async () => body,
	} as unknown as Response;
}

beforeEach(() => {
	getDecryptedConnection.mockReset();
	vi.unstubAllGlobals();
});

describe("purgeR2Cache", () => {
	it("purges the object's public URL through the Cloudflare API", async () => {
		getDecryptedConnection.mockResolvedValue(connection);
		const fetchMock = vi
			.fn()
			.mockResolvedValue(jsonResponse(200, { success: true }));
		vi.stubGlobal("fetch", fetchMock);

		const result = await purgeR2Cache(
			ctx,
			"c1",
			"media",
			"images/cat.png",
		);

		expect(result).toEqual({
			success: true,
			url: "https://cdn.example.com/images/cat.png",
		});
		expect(fetchMock).toHaveBeenCalledWith(
			"https://api.cloudflare.com/client/v4/zones/zone123/purge_cache",
			expect.objectContaining({
				method: "POST",
				headers: expect.objectContaining({ Authorization: "Bearer tok" }),
				body: JSON.stringify({
					files: ["https://cdn.example.com/images/cat.png"],
				}),
			}),
		);
	});

	it("rejects non-R2 connections", async () => {
		getDecryptedConnection.mockResolvedValue({ ...connection, type: "s3" });
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const result = await purgeR2Cache(ctx, "c1", "media", "a.txt");

		expect("error" in result).toBe(true);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("rejects the r2.dev development domain", async () => {
		getDecryptedConnection.mockResolvedValue({
			...connection,
			publicUrl: "https://pub-abc.r2.dev",
		});
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const result = await purgeR2Cache(ctx, "c1", "media", "a.txt");

		expect("error" in result && result.error).toMatch(/r2\.dev/);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("requires a Cloudflare zone id and API token", async () => {
		getDecryptedConnection.mockResolvedValue({
			...connection,
			cfApiToken: null,
		});
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const result = await purgeR2Cache(ctx, "c1", "media", "a.txt");

		expect("error" in result && result.error).toMatch(/Zone ID and API Token/);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("rejects folders", async () => {
		getDecryptedConnection.mockResolvedValue(connection);
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const result = await purgeR2Cache(ctx, "c1", "media", "images/");

		expect("error" in result).toBe(true);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("maps Cloudflare auth failures to a safe message", async () => {
		getDecryptedConnection.mockResolvedValue(connection);
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				jsonResponse(403, {
					success: false,
					errors: [{ code: 10000, message: "Authentication error" }],
				}),
			),
		);

		const result = await purgeR2Cache(ctx, "c1", "media", "a.txt");

		expect("error" in result && result.error).toMatch(/Cache Purge/);
	});
});
