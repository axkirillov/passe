import { requestCard } from "./card-server.ts";

const [file, cwd, script] = process.argv.slice(2);
process.exitCode = await requestCard({ file: file!, cwd: cwd!, declinedText: "not yet" }, script);
