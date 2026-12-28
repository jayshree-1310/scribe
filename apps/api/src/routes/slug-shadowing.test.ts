/**
 * A title or name shaped like another row's id must not take that row's
 * address: ids are what the API returns and the client sends back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestApi, databaseAvailable } from "../test/harness.js";

const api = new TestApi();
const available = await databaseAvailable();

beforeAll(async () => {
  if (available) await api.start();
}, 30_000);

afterAll(async () => {
  if (available) await api.stop();
});

describe.skipIf(!available)("names shaped like ids", () => {
  it("does not let a channel take over another channel's posts", async () => {
    const victim = await api.createUser("vic");
    const attacker = await api.createUser("att");
    const channel = await api.createChannel({
      name: `Victim ${api.runId}`,
      authorId: victim,
    });
    const postId = await api.createChannelPost({
      channelId: channel.id,
      title: "Original",
      content: "Original body.",
      postedAt: new Date(),
    });

    const created = await api.request("/api/channels", {
      method: "POST",
      as: attacker,
      body: { name: channel.id },
    });
    expect(created.status).toBe(201);
    expect(created.body.channel.slug).not.toBe(channel.id);

    const edit = await api.request(`/api/channels/posts/${postId}`, {
      method: "PATCH",
      as: attacker,
      body: { title: "Taken over" },
    });
    expect(edit.status).toBe(403);
    const remove = await api.request(`/api/channels/posts/${postId}`, {
      method: "DELETE",
      as: attacker,
    });
    expect(remove.status).toBe(403);
  });

  it("does not give a channel an id as its slug", async () => {
    const owner = await api.createUser("own");
    const id = "11111111-2222-3333-4444-555555555555";
    const created = await api.request("/api/channels", {
      method: "POST",
      as: owner,
      body: { name: id },
    });
    expect(created.body.channel.slug).not.toBe(id);
  });
});
