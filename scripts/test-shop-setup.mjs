// Makes the password for the test shop's two logins and prints the SQL that
// sets it (supabase/add-test-shops.sql must have run first).
//
//   node scripts/test-shop-setup.mjs <password file> [--rotate]
//
// The password is written to the file you name, readable only by you, and is
// never printed. What is printed holds only its scrypt hashes. Run the printed
// SQL on the database as its owner. With --rotate a new password is made, which
// signs the old sessions out once the SQL has run.
import crypto from "node:crypto";
import fs from "node:fs";
import { hashPassword } from "../lib/passwords.ts";

const file = process.argv[2];
const rotate = process.argv.includes("--rotate");
if (!file || file.startsWith("--")) {
  console.error("Usage: node scripts/test-shop-setup.mjs <password file> [--rotate]");
  process.exit(2);
}

let password = !rotate && fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : "";
if (!password) {
  password = crypto.randomBytes(24).toString("base64url");
  fs.writeFileSync(file, `${password}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

console.log(`select shop.fittings_test_shop_setup('${hashPassword(password)}', '${hashPassword(password)}');`);
