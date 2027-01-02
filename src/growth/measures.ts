/** What a goal of a campaign can count. */
export const MEASURES = { leads: "leads", sales: "sales", clicks: "clicks", reach: "people reached", posts: "posts" } as const;
export type Measure = keyof typeof MEASURES;
