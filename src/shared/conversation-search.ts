export const CONVERSATION_SEARCH_LIMIT = 100;
export const CONVERSATION_QUERY_LIMIT = 256;
export const CONVERSATION_SEARCH_BEFORE = 35;
export const CONVERSATION_SEARCH_AFTER = 55;
export const CONVERSATION_SEARCH_ANCHOR = 80;
export const CONVERSATION_TURN_SUMMARY_LIMIT = 60;

export interface ConversationSearchInput {
  conversationId: string;
  query: string;
  scope: 'all' | 'user' | 'assistant';
}

export interface ConversationSearchHit {
  turn: number;
  role: '用户' | 'AI';
  before: string;
  match: string;
  after: string;
  anchorText: string;
}

export function normalizeConversationMessageText(
  text: string,
  role: ConversationSearchHit['role'] = 'AI',
) {
  const clean = text.replace(/\s+/g, ' ').trim();
  return role === 'AI' ? clean.replace(/^(?:智能体说|Agent says)\s*[:：]?\s*/i, '') : clean;
}

export function summarizeConversationTurn(text: string) {
  const body = text.replace(
    /<(ADDITIONAL_METADATA|CONTEXT_SUMMARY|SYSTEM_MESSAGE)>[\s\S]*?(?:<\/\1>|$)/gi,
    ' ',
  );
  const request = /<USER_REQUEST>([\s\S]*?)(?:<\/USER_REQUEST>|$)/i.exec(body)?.[1] ?? body;
  const clean = normalizeConversationMessageText(
    request.replace(/<\/?USER_REQUEST>/gi, ''),
    '用户',
  );
  const limit = CONVERSATION_TURN_SUMMARY_LIMIT;
  const characters = Array.from(clean.slice(0, 2 * (limit + 1)));
  return characters.length > limit ? `${characters.slice(0, limit - 1).join('')}…` : clean;
}

export function conversationSearchPattern(query: string) {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
}

export function conversationSearchHit(
  text: string,
  pattern: RegExp,
  turn: number,
  role: ConversationSearchHit['role'],
): ConversationSearchHit | undefined {
  const hit = pattern.exec(text);
  if (!hit) return;
  const end = hit.index + hit[0].length;
  return {
    turn,
    role,
    before:
      hit.index > CONVERSATION_SEARCH_BEFORE
        ? '…' + text.slice(hit.index - CONVERSATION_SEARCH_BEFORE, hit.index)
        : text.slice(0, hit.index),
    match: hit[0],
    after:
      text.length - end > CONVERSATION_SEARCH_AFTER
        ? text.slice(end, end + CONVERSATION_SEARCH_AFTER) + '…'
        : text.slice(end),
    anchorText: text.slice(0, CONVERSATION_SEARCH_ANCHOR),
  };
}
