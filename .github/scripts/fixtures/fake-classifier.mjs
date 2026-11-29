// Test double for server/src/db/migration-risk.ts (BACK-174 B6), used only by test-deploy-admission.sh.
// Same export and return shape as the real checkMigration(file, sql). The declared class comes from the real header
// line ("-- migration-class: X"); the detected class comes from a fixture-only line ("-- fake-detected: Y", default
// additive). A file with no header reports a problem, as the real classifier does after the baseline. The note comes
// from a "-- migration-risk: X" line; a risky or destructive declaration without one reports a problem, as the real one
// does, unless the fixture-only line "-- fake-no-note-problem" is present (to prove admission checks the note itself).
export function checkMigration(file, sql) {
  const declared = /^-- migration-class: (\w+)$/m.exec(sql)?.[1];
  const detected = /^-- fake-detected: (\w+)$/m.exec(sql)?.[1] ?? 'additive';
  const note = /^-- migration-risk: (.*)$/m.exec(sql)?.[1]?.trim() || undefined;
  const problems = declared ? [] : [`${file}: missing header line "-- migration-class: additive|risky|destructive"`];
  if (declared && declared !== 'additive' && !note && !/^-- fake-no-note-problem$/m.test(sql)) problems.push(`${file}: needs a migration-risk note`);
  return { file, detected: { class: detected, findings: [] }, declared, note, problems };
}
