#!/usr/bin/env node
// Classement des massifs pour le week-end. Usage : NODE_USE_ENV_PROXY=1 node scripts/week-end.mjs [--json]
import { classer, formatWeekEnd } from "../week-end.js";
const r = await classer();
console.log(process.argv.includes("--json") ? JSON.stringify(r, null, 1) : formatWeekEnd(r));
