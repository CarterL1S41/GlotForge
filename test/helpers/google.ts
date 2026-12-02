import crypto from "crypto";
import { json, respond } from "./network";

/**
 * A made-up Google service account for tests. The key pair is real, so a
 * test can check that what GlotForge signs verifies against it, but it is
 * generated on the spot and belongs to no project.
 */

export interface TestServiceAccount {
  /** The key file's contents, as GlotForge reads them from the environment. */
  keyJson: string;
  publicKey: crypto.KeyObject;
  email: string;
  project: string;
}

let cached: TestServiceAccount | null = null;

export function testServiceAccount(): TestServiceAccount {
  if (!cached) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const email = "voice@example-project.iam.gserviceaccount.com";
    const project = "example-project";
    cached = {
      keyJson: JSON.stringify({
        type: "service_account",
        project_id: project,
        client_email: email,
        private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
      }),
      publicKey,
      email,
      project,
    };
  }
  return cached;
}

export const TOKEN_ADDRESS = "https://oauth2.googleapis.com/token";

/** Answer the sign-in request with a token. */
export function answerSignIn(token = "test-token", expiresIn = 3600): void {
  respond("oauth2.googleapis.com/token", () =>
    json({ access_token: token, expires_in: expiresIn }),
  );
}

/** An MP3 of `count` empty MPEG-2 frames: 24 ms each, so 125 frames is 3 s. */
export function mp3Of(count: number): Buffer {
  const frame = Buffer.alloc(192);
  Buffer.from([0xff, 0xf3, 0x84, 0x00]).copy(frame, 0);
  return Buffer.concat(Array.from({ length: count }, () => frame));
}

/** Milliseconds of audio in mp3Of(count). */
export const mp3Ms = (count: number) =>
  Math.round(((count * 576) / 24000) * 1000);
