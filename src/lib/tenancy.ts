import { q1 } from "./db";
import { AppError } from "./errors";

/**
 * Businesses that signed up themselves share this server with the brands of its owner. They must not reach the server's inside
 * network or spend its owner's money.
 */
export const ownsInstallation = async (userId: string) => Boolean(await q1(`SELECT 1 FROM users WHERE id=$1 AND role='owner'`, [userId]));
export const isGuestBrand = async (workspaceId: string) => Boolean(await q1(`SELECT 1 FROM workspaces w JOIN users u ON u.id=w.owner_id WHERE w.id=$1 AND u.role<>'owner'`, [workspaceId]));
/** Anyone else may use the AI companies' own addresses only: a free address could point inside this server. */
export async function assertAiAddress(userId: string, kind: string, custom: boolean) {
  if ((custom || kind === "ollama" || kind === "openai_compatible") && !(await ownsInstallation(userId))) throw new AppError("AI_ADDRESS_NOT_ALLOWED", "On this Torch you can connect OpenAI, Anthropic, Google, DeepSeek or Qwen with your own key, without another address", 403);
}
