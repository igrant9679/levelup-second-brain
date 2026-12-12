/** What the mail copier and the two providers share (build -326). */
import type { Addr, Box, DraftMode, KnownRow, MailBody, MailHead, PulledMail } from "./mailStore";

/** status 0 = no answer at all. `unsure` = the request that sends was made and its outcome is unknown. */
export class MailError extends Error {
  unsure = false;
  constructor(message: string, public status: number, public retryAfter = 0, public code = "") { super(message); this.name = "MailError"; }
}

/** Where a provider's copier puts what it reads. */
export interface Sink {
  known(extIds: string[]): Promise<(extId: string) => KnownRow | undefined>;
  save(mails: PulledMail[]): Promise<void>;
  remote(row: KnownRow, p: { read?: boolean; flagged?: boolean; box?: Box; src?: string | null }): Promise<void>;
  deleted(row: KnownRow): Promise<void>;
  /** Store the position reached, so a restart carries on from here. */
  checkpoint(): Promise<void>;
  outOfTime(): boolean;
}

export interface Outgoing {
  mode: DraftMode; from: Addr; to: Addr[]; cc: Addr[]; bcc: Addr[]; subject: string; html: string; tz?: string;
  original?: { extId: string; at: number; head: MailHead; body: MailBody | null };
}
