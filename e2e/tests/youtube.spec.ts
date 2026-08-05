import { API_BASE, expect, test } from "./fixtures";

/**
 * The finance-YouTube case: a channel whose whole format is calling a crash,
 * measured against whether the crashes happened.
 *
 * The seeded channels are fictional. Real channels are analyzed live from what
 * is actually on the page — no invented outcomes are ever attached to a real
 * person or channel.
 */
test.describe("YouTube", () => {
  test("scores a video title against its description and resolves the channel", async ({
    context,
  }) => {
    const page = await context.newPage();
    await page.goto("/youtube-watch.html");

    await expect(page.getByTestId("cbl-badge")).toBeVisible();
    const score = Number(await page.getByTestId("cbl-score").innerText());
    expect(score).toBeGreaterThan(50);

    // The channel is the author: single-token handles must still resolve.
    await expect(page.getByTestId("cbl-badge-subtitle")).toContainText("Crash Call Capital");

    await page.getByTestId("cbl-badge").click();
    const signals = page.getByTestId("cbl-signal");
    const ids = await signals.evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).dataset.signalId),
    );
    expect(ids).toContain("alarm_bait");
  });

  test("a crash caller's failed predictions show up as a poor track record", async ({
    context,
  }) => {
    const page = await context.newPage();
    await page.goto("/youtube-watch.html");
    await page.getByTestId("cbl-badge").click();
    await page.getByTestId("cbl-tab-authors").click();

    const author = page.getByTestId("cbl-author").first();
    await expect(author).toContainText("Crash Call Capital");

    const trust = Number(await page.getByTestId("cbl-trust-index").first().innerText());
    expect(trust).toBeLessThan(45);
    // Seeded outcomes: three crash calls, none of which happened.
    await expect(author).toContainText(/resolved/);
  });

  test("a careful valuation channel outranks the crash caller", async ({ context }) => {
    // The badge is replaced by the panel when it opens, so read the score first.
    const read = async (path: string) => {
      const page = await context.newPage();
      await page.goto(path);
      await expect(page.getByTestId("cbl-badge")).toBeVisible();
      const score = Number(await page.getByTestId("cbl-score").innerText());

      await page.getByTestId("cbl-badge").click();
      await page.getByTestId("cbl-tab-authors").click();
      const trust = Number(await page.getByTestId("cbl-trust-index").first().innerText());
      return { score, trust };
    };

    const crash = await read("/youtube-watch.html");
    const careful = await read("/youtube-watch-careful.html");

    expect(careful.trust).toBeGreaterThan(crash.trust);
    // And the careful video's own title is not bait.
    expect(careful.score).toBeLessThan(crash.score);
  });

  test("a channel page shows the channel's record without an article to score", async ({
    context,
  }) => {
    const page = await context.newPage();
    await page.goto("/youtube-channel.html");

    await expect(page.getByTestId("cbl-badge")).toBeVisible();
    await expect(page.getByTestId("cbl-badge-subtitle")).toContainText("Crash Call Capital");

    await page.getByTestId("cbl-badge").click();
    const author = page.getByTestId("cbl-author").first();
    await expect(author).toContainText("Crash Call Capital");
    await expect(author).toContainText("youtube.com");

    // A channel page has no clickbait score, so no claims tab is offered.
    await expect(page.getByTestId("cbl-tab-predictions")).toHaveCount(0);
  });

  test("resolving a prediction against evidence moves the channel's record", async ({
    context,
  }) => {
    const page = await context.newPage();
    await page.goto("/youtube-watch-careful.html");
    await page.getByTestId("cbl-badge").click();

    await page.getByTestId("cbl-tab-authors").click();
    const before = Number(await page.getByTestId("cbl-trust-index").first().innerText());

    await page.getByTestId("cbl-tab-predictions").click();
    const claim = page
      .getByTestId("cbl-claim")
      .filter({ hasText: "grow free cash flow more slowly" })
      .first();
    await expect(claim).toBeVisible();
    const claimId = await claim.getAttribute("data-claim-id");
    await claim.getByTestId("cbl-mark-false").click();
    await expect(claim.getByTestId("cbl-claim-resolution")).toContainText("did not happen");

    await page.getByTestId("cbl-refresh").click();
    await page.getByTestId("cbl-tab-authors").click();
    await expect
      .poll(async () => Number(await page.getByTestId("cbl-trust-index").first().innerText()))
      .toBeLessThan(before);

    // The backend record is shared across this suite by design, so put the claim
    // back — otherwise this test silently changes what later ones observe.
    await page.request.post(`${API_BASE}/api/v1/claims/${claimId}/resolution`, {
      data: { resolution: "unresolved" },
    });
  });
});

test.describe("Track record shape", () => {
  test("a perma-bear with one lucky hit is flagged as a broken clock", async ({ context }) => {
    const page = await context.newPage();
    await page.goto("/youtube-watch.html");
    await page.getByTestId("cbl-badge").click();
    await page.getByTestId("cbl-tab-authors").click();

    const record = page.getByTestId("cbl-record").first();
    await expect(page.getByTestId("cbl-broken-clock").first()).toBeVisible();
    await expect(record).toContainText("Broken clock");

    // The single hit must be visible without rescuing the record.
    await expect(record).toContainText(/only 1 of \d+ resolved true/);
    await expect(page.getByTestId("cbl-batting-average").first()).toContainText("14% hit rate");
    await expect(page.getByTestId("cbl-direction").first()).toContainText("calls down 100%");
    await expect(record).toContainText(/would have been more accurate/);
  });

  test("a channel whose calls land is not flagged, even when one-directional", async ({
    context,
  }) => {
    const page = await context.newPage();
    await page.goto("/youtube-watch-careful.html");
    await page.getByTestId("cbl-badge").click();
    await page.getByTestId("cbl-tab-authors").click();

    await expect(page.getByTestId("cbl-record").first()).toBeVisible();
    await expect(page.getByTestId("cbl-broken-clock")).toHaveCount(0);
    await expect(page.getByTestId("cbl-batting-average").first()).toContainText("100% hit rate");
  });
});
