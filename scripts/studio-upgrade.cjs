// Assemble the missing historical functions without reapplying blanket privileges.
const fs = require('node:fs');
const dir = 'supabase/migrations/';
function read(id) {
  return fs.readFileSync(dir + fs.readdirSync(dir).find(x => x.startsWith(id)), 'utf8');
}
const project = read('004');
const permissions = read('006');

const upgrade = [
  'begin;',
  project.slice(project.indexOf('create or replace function public.generate_invite_code')),
  permissions.slice(0, permissions.indexOf('-- 6. Delete Project')),

  read('012'),
  process.argv.includes('--apply') ? 'commit;' : 'rollback;'
].join('\n');
process.stdout.write(upgrade);
