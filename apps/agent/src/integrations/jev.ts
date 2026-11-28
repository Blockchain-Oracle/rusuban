import { JEV } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';

/**
 * TypeSafe Jev (`POST /v1/systemone`): judgement questions answered with calibrated confidence
 *. Jev never does arithmetic or dates; code does those.
 */

export type JevQuestion =
  | { type: 'noul'; instructions: string }
  | { type: 'choice'; instructions: string; criteria: Record<string, string> }
  | { type: 'score'; instructions: string; criteria: string[] };

export type JevAnswers = Record<
  string,
  {
    type: string;
    noul?: number;
    choice?: string;
    score?: number;
    confidence?: number;
    probabilities?: Record<string, number>;
  }
>;

export async function jevAsk(
  gw: GatewayClient,
  state: Record<string, unknown>,
  questions: Record<string, JevQuestion>,
): Promise<JevAnswers> {
  const body = await gw.json<{ answers?: JevAnswers }>('typesafe', '/v1/systemone', {
    method: 'POST',
    body: JSON.stringify({ model: JEV.model, state, questions }),
  });
  return body.answers ?? {};
}

/**
 * Did the owner themselves state this fact in their own words? Guards the `remember` tool, so
 * text from an email the model read can never become a lasting "owner fact".
 */
export async function ownerStated(
  gw: GatewayClient,
  ownerText: string,
  fact: string,
): Promise<number | null> {
  if (!gw.has('typesafe')) return null;
  try {
    const answers = await jevAsk(
      gw,
      { owner_message: ownerText, fact },
      {
        stated: {
          type: 'noul',
          instructions:
            'Does `owner_message` itself state `fact` (about the owner, their preferences or the people they deal with)? Only the owner_message counts.',
        },
      },
    );
    const p = answers.stated?.noul;
    return typeof p === 'number' ? p : null;
  } catch {
    return null;
  }
}

/**
 * "Because you said": does the owner's own text ask for this action? Only the owner's words go
 * in, never tool output. Returns Jev's yes-probability, or null if Jev can't answer.
 */
export async function ownerAsked(
  gw: GatewayClient,
  ownerText: string,
  action: string,
): Promise<number | null> {
  if (!gw.has('typesafe')) return null;
  try {
    const answers = await jevAsk(
      gw,
      { owner_message: ownerText, proposed_action: action },
      {
        asked: {
          type: 'noul',
          instructions:
            'Does `owner_message` itself ask for exactly `proposed_action` (same recipient, same thing)?',
        },
      },
    );
    const p = answers.asked?.noul;
    return typeof p === 'number' ? p : null;
  } catch {
    return null;
  }
}
