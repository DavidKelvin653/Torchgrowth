import { opportunityBot, performanceBot, strategyBot } from "./analysis-bots";
import { advertisingBot, conversionBot, githubBot, guardianBot } from "./business-bots";
import { competitorBot, feedbackBot, trendsBot } from "./youtube-bots";
import type { BotDefinition, BotKey } from "./types";

export const BOTS: Record<BotKey, BotDefinition> = {
  performance: performanceBot, trends: trendsBot, competitor: competitorBot, conversion: conversionBot, advertising: advertisingBot,
  github: githubBot, opportunity: opportunityBot, feedback: feedbackBot, strategy: strategyBot, guardian: guardianBot,
};
