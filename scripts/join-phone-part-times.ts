/**
 * INF-7175: the part-times.json of a phone check of every part that was dealt into jobs, joined from its jobs, and
 * INF-7181: its part-work.json the same way.
 *
 * Each dealt job runs only some parts on its own phone Mac, the phone release's call among them (INF-7079's fix 5),
 * so no job's gate writes the whole record. Each gate keeps its ordinary passes' minutes as pass-times.json and their
 * work as pass-work.json, and its job uploads both; phone.yml's `part-times` job downloads them into one folder and runs
 * `node scripts/join-phone-part-times.ts --jobs <the dealt jobs> --from <that folder> --out <part-times.json>
 * --work-out <part-work.json>`.
 * It writes each record only when every part on every dealt device has its entry, and otherwise names in a warning
 * each pass with none and writes nothing; either way it passes, since the records never hold a check.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { joinPhonePassTimes, joinPhonePassWork, PHONE_DEVICES, PHONE_PASS_TIMES, PHONE_PASS_WORK, type PhonePassTimes, type PhonePassWork,
  readPhonePlan } from "./phone-test-plan.ts";

const { values } = parseArgs({ options: { jobs: { type: "string" }, from: { type: "string" }, out: { type: "string" }, "work-out": { type: "string" } } });
if (!values.jobs || !values.from || !values.out || !values["work-out"]) throw new Error("Pass --jobs, --from, --out and --work-out");
const dealt = (JSON.parse(values.jobs) as { passes: unknown }[]).flatMap((job) => readPhonePlan(JSON.stringify(job.passes)));
const devices = PHONE_DEVICES.filter((device) => dealt.some((pass) => pass.device === device));
// download-artifact puts each of two or more artifacts a pattern matched in a folder of its name, but a lone one
// straight in the folder (since its version 5), and makes no folder when the pattern matched none.
const from = values.from;
const files = existsSync(from) ? readdirSync(from, { recursive: true, encoding: "utf8" }) : [];
const kept = <Kept>(name: string) => files.filter((file) => basename(file) === name)
  .map((file) => JSON.parse(readFileSync(join(from, file), "utf8")) as Kept);
const keptTimes = kept<PhonePassTimes>(PHONE_PASS_TIMES);
const { times, missing } = joinPhonePassTimes(devices, keptTimes);
if (missing.length) {
  console.log(`::warning title=Phone part times::The dealt jobs kept no time for ${missing.join(", ")}, so this check keeps no part-times.json`);
} else {
  writeFileSync(values.out, `${JSON.stringify(times, null, 2)}\n`);
  console.log(`Joined every part's time on the ${devices.join(", ")} from ${keptTimes.length} jobs into ${values.out}`);
}
const keptWork = kept<PhonePassWork>(PHONE_PASS_WORK);
const work = joinPhonePassWork(devices, keptWork);
if (work.missing.length) {
  console.log(`::warning title=Phone part work::The dealt jobs kept no work for ${work.missing.join(", ")}, so this check keeps no part-work.json`);
} else {
  writeFileSync(values["work-out"], `${JSON.stringify(work.work, null, 2)}\n`);
  console.log(`Joined every part's work on the ${devices.join(", ")} from ${keptWork.length} jobs into ${values["work-out"]}`);
}
