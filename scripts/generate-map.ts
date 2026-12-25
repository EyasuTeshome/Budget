import bundledMaps from '../src/data/maps.json';
import { generateValidatedMap } from '../src/sim/mapGenerator';
import { validateMap } from '../src/sim/mapValidator';
import type { MapDefinition } from '../src/sim/types';

function main(): void {
  const args = process.argv.slice(2);
  const seedArg = args.find((a) => a.startsWith('--seed='));
  const seed = seedArg ? Number(seedArg.split('=')[1]) : Date.now() >>> 0;

  console.log('--- Validating bundled maps.json ---');
  for (const map of bundledMaps as MapDefinition[]) {
    const res = validateMap(map);
    const status = res.ok ? 'PASS' : 'FAIL';
    console.log(
      `[${status}] ${map.name} (${map.id}) — stations=${map.stations.length}, budget=${map.budgetTokens}, mstNeed=${res.mstRemainingCost}, minSpacing=${res.minStationSpacing.toFixed(2)}`,
    );
    if (!res.ok) {
      console.error('  Errors:', res.errors.join('; '));
      process.exitCode = 1;
    }
  }

  console.log(`\n--- Generating reachability-validated map (seed=${seed}) ---`);
  const generated = generateValidatedMap(seed);
  console.log(
    `Accepted "${generated.map.name}" in ${generated.attempts} attempt(s) — budget=${generated.map.budgetTokens}, mstNeed=${generated.validation.mstRemainingCost}, minSpacing=${generated.validation.minStationSpacing.toFixed(2)}`,
  );
  console.log(JSON.stringify(generated.map, null, 2));
}

main();
