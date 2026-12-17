/**
 * The platform owner's own Telegram chat: the one chat that belongs to Mohamed
 * rather than to any cafe. Two things reach it and nothing else: the notice when a
 * cafe signs itself up, and a copy of every cafe's shift close. It is never a
 * cafe's report chat and never a broadcast.
 */
export const PLATFORM_OWNER_CHAT_ID = 6284004177;

export function isPlatformChat(chatId: number | string | null | undefined): boolean {
  return chatId != null && String(chatId) === String(PLATFORM_OWNER_CHAT_ID);
}

/**
 * Whether a shift close still needs the platform copy. A cafe that has already
 * linked the platform chat as one of its own report chats (The King has) was sent
 * this report through its own chats; a second copy would put the same report in
 * the same chat twice.
 */
export function needsPlatformCopy(chatIds: Array<number | string | null | undefined>): boolean {
  return !chatIds.some((chatId) => isPlatformChat(chatId));
}
