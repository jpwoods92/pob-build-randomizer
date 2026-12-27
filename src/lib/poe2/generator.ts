import { Rng } from '../rng.ts';
import { computePoe2RequiredAttributes, generatePoe2Gear, syncPoe2GearWithNewTree } from './items.ts';
import { buildPoe2PobXml, encodePobCode } from './pob-export.ts';
import { generatePoe2Skills, pickPoe2MainSkillAndWeapon } from './skills.ts';
import { generatePoe2PassiveTree, pickPoe2Archetype } from './tree.ts';
import type {
  Poe2BuildOptions,
  Poe2GameData,
  Poe2GeneratedBuild,
} from './types.ts';

function makeTitle(mainSkillName: string, ascName: string): string {
  return `${mainSkillName} ${ascName}`;
}

async function finalizePoe2Build(
  data: Poe2GameData,
  partial: Omit<Poe2GeneratedBuild, 'xml' | 'pobCode'>,
): Promise<Poe2GeneratedBuild> {
  const xml = buildPoe2PobXml(partial, data.tree);
  const pobCode = await encodePobCode(xml);
  return { ...partial, xml, pobCode };
}

export async function generatePoe2Build(
  data: Poe2GameData,
  opts: Poe2BuildOptions,
): Promise<Poe2GeneratedBuild> {
  const options: Poe2BuildOptions = { ...opts };
  const rng = new Rng(options.seed);
  const selection = pickPoe2Archetype(data.tree, options, rng.fork('archetype'));
  const { mainSkill, weaponSetup } = pickPoe2MainSkillAndWeapon(data, selection, rng.fork('mainSkill'));
  const tree = generatePoe2PassiveTree(data.tree, options, selection, rng.fork('tree'));

  // Gear is generated before skills so Spirit budget reflects Sceptre / Amulet / Body Armour Spirit.
  const gear = generatePoe2Gear(data, options, selection, tree, weaponSetup, rng.fork('gear'));
  const spiritBudget = 100 + gear.spiritFromGear;
  const skills = generatePoe2Skills(
    data,
    selection,
    mainSkill,
    weaponSetup,
    spiritBudget,
    options.level,
    rng.fork('skills'),
  );

  // Reconcile required attributes with final skill gem requirements.
  const allGems = skills.groups.flatMap((g) => g.gems.map((gi) => gi.gem));
  gear.requiredAttributes = computePoe2RequiredAttributes(gear.items, allGems);

  const title = makeTitle(mainSkill.name, selection.ascendancy.name);
  return finalizePoe2Build(data, {
    options,
    classData: selection.classData,
    ascendancy: selection.ascendancy,
    damageStyle: selection.damageStyle,
    defenseStyle: selection.defenseStyle,
    title,
    tree,
    skills,
    gear,
  });
}

export async function rerollPoe2Tree(
  data: Poe2GameData,
  build: Poe2GeneratedBuild,
  rerollSeed: string,
): Promise<Poe2GeneratedBuild> {
  const rng = new Rng(rerollSeed);
  const selection = {
    classData: build.classData,
    ascendancy: build.ascendancy,
    damageStyle: build.damageStyle,
    defenseStyle: build.defenseStyle,
  };
  const tree = generatePoe2PassiveTree(data.tree, build.options, selection, rng.fork('tree'));
  const allGems = build.skills.groups.flatMap((g) => g.gems.map((gi) => gi.gem));
  const gear = syncPoe2GearWithNewTree(data, build.gear, selection, tree, build.options.level, rng.fork('jewels'), allGems);
  return finalizePoe2Build(data, {
    options: { ...build.options },
    classData: build.classData,
    ascendancy: build.ascendancy,
    damageStyle: build.damageStyle,
    defenseStyle: build.defenseStyle,
    title: build.title,
    tree,
    skills: build.skills,
    gear,
  });
}
