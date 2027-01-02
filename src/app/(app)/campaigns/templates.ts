import { BadgePercent, BookOpen, CalendarDays, Lightbulb, Megaphone, Sunrise } from "lucide-react";
/** Ready-made posting plans. They only fill in the form: the person checks it, and nothing goes out before it is approved. */
export const PLANS = [
  { key: "daily", icon: Sunrise, name: "Every morning", about: "One post a day about what you sell, from the facts you approved.", when: "Every day at 09:00", goal: "Stay in the minds of my customers", weekdays: [1, 2, 3, 4, 5, 6, 7], time: "09:00", days: null },
  { key: "launch", icon: Megaphone, name: "New product", about: "Two weeks that introduce something new, one post a day.", when: "Every day at 10:00, for 14 days", goal: "Make a new product known", weekdays: [1, 2, 3, 4, 5, 6, 7], time: "10:00", days: 14 },
  { key: "week", icon: CalendarDays, name: "Three times a week", about: "A calm rhythm that is easy to check and approve.", when: "Monday, Wednesday and Friday at 12:00", goal: "Post regularly", weekdays: [1, 3, 5], time: "12:00", days: null },
  { key: "weekend", icon: BadgePercent, name: "Weekend shoppers", about: "Posts for the days on which many people have time to buy.", when: "Friday, Saturday and Sunday at 17:00", goal: "Sell more at the weekend", weekdays: [5, 6, 7], time: "17:00", days: null },
  { key: "tips", icon: Lightbulb, name: "Tip of the week", about: "One useful tip a week that shows that you know your work.", when: "Every Tuesday at 08:00", goal: "Show what we know", weekdays: [2], time: "08:00", days: null },
  { key: "evening", icon: BookOpen, name: "Evening readers", about: "Posts from Monday to Thursday, when people are home from work.", when: "Monday to Thursday at 19:00", goal: "Reach people in the evening", weekdays: [1, 2, 3, 4], time: "19:00", days: null },
] as const;
