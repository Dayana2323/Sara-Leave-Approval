// Safe test: checks the Zoho connection WITHOUT applying any leave.
// Usage: npm run check-zoho -- someone@yourcompany.com
import { findEmployeeByEmail, getLeaveTypes } from '../src/zoho.js';

const email = process.argv[2];
if (!email) {
  console.log('Usage: npm run check-zoho -- someone@yourcompany.com');
  process.exit(1);
}

try {
  const emp = await findEmployeeByEmail(email);
  if (!emp) {
    console.log(`❌ No Zoho employee found for ${email}`);
    process.exit(1);
  }
  console.log('✅ Employee found:', emp);
  const types = await getLeaveTypes(emp.recordId);
  console.log('✅ Leave types:');
  for (const t of types) console.log(`   - ${t.name} (id ${t.id}, balance ${t.balance ?? 'n/a'})`);
} catch (e) {
  console.log('❌', e.message);
  process.exit(1);
}
