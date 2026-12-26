# Known issues

An entry stays here until its cause is proven and fixed. "It passed again" is not a reason to remove it.

## KI-1: browser test T42 failed once (open)
**What happened.** 25 December 2026, 13:48 UTC, commit before `8554f52`. In the last part of T42, opening a page (`v.goto`, straight after "1 customer added") failed, and T43 then failed because it uses T42's account. The error text was cut off when it was printed, so whether it was a time-out or a broken connection is not known.

**What is known.** That run took 160 seconds; the same two tests normally take about 25. It started seconds after files that every page uses were changed.

**What was tried, without making it happen again** (separate copy of the same commit, simulated providers):

| Condition | Runs | Failures |
| --- | --- | --- |
| Clean or warm start, some straight after a production build | 10 | 0 |
| Development cache of the previous commit, then a build, then the new code | 5 | 0 |
| Fourteen processes keeping all four processors busy | 3 | 0 |

**Most likely, not proven:** the development server was still rebuilding pages and answered later than the test's 15 seconds. The customer's own code is not known to be involved, but that is not proven either. The development server is never used in production.

**A clue, 25 December 2026, 17:20 UTC.** Just after the test machine was restarted, the development server did not start within 180 seconds and warned of a slow disk; minutes later the same start took seconds. A slow disk could explain the first failure too. Not proven.

**Now in place.** `tests/e2e/keep-failures.ts` keeps every browser failure in `data/e2e-failures.log` with the whole error, how long it took, how busy the machine was and the server's last words. If it happens again, start there.

## KI-2: a video test failed once under heavy load (open)
**What happened.** 26 December 2026, 00:47 UTC. `phase2.test.ts`, "accepts a licensed audio upload and mixes it", failed because `ffmpeg` stopped after about 8 seconds. Four test groups, a production build and the lint check were running on the same machine. The stored message is cut at the start of the command, so the reason `ffmpeg` gave is lost.

**What is known.** The file passed alone (12 of 12), and passed again in a full run without a build beside it (738 of 738). The code for videos was not changed.

**Most likely, not proven:** too little memory while everything ran together. If it happens again, keep the end of the message instead of its start.
