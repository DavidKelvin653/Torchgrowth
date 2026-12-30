-- 1,500 was too small for plans, workflows and websites: the answer was cut off and could not be used, for every new business.
-- Only the size nobody chose is changed. The limits per day and per month, in tokens and money, stay as they are.
ALTER TABLE ai_budgets ALTER COLUMN max_output_tokens SET DEFAULT 4000;
UPDATE ai_budgets SET max_output_tokens=4000 WHERE max_output_tokens=1500;
