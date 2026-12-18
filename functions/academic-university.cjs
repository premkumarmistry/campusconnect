const { seed, groups, normalizeAcademic, lookup } = require('./academic-data.cjs');

const schools = [
  ['btech_mtech', 'School of Science, Engineering & Technology Skills', ['School of Science Engineering and Technology Skills']],
  ['MANAGEMENT', 'School of Management & Commerce Skills', ['School of Management and Commerce Skills']],
  ['HUMANITIES', 'School of Humanities Skills', []],
  ['DESIGN', 'School of Design & Creative Skills', ['School of Design and Creative Skills']],
].map(([id, label, aliases]) => ({ id, label, aliases, active: true }));

const programmes = [
  ...seed.programmes, ...[
    ['BSc', 'B.Sc.', 8], ['BA', 'B.A. (Honours)', 8], ['Diploma', 'Diploma (two-year pathway)', 4],
    ['BVoc', 'B.Voc.', 6], ['PGDiploma', 'Postgraduate Diploma (one-year pathway)', 2],
    ['IntegratedMDesign', 'Integrated M.Des.', 10],
  ].map(([id, label, semesters]) => ({ id, label, semesters, aliases: [], active: true })),
];
const branches = [
  ['BTech', 'btech_ct', 'Computer Technology'],
  ['BTech', 'btech_it', 'Information Technology'],
  ['BTech', 'btech_mech', 'Mechatronics Engineering'],
  ['BTech', 'btech_ctm', 'Construction Technology & Management'],
  ['MTech', 'mtech_dsai', 'Data Science & Artificial Intelligence', ['Data Science and Artificial Intelligence', 'Data Science & AI', 'Data Science and AI']],
  ['MTech', 'mtech_cyber', 'Cyber Security', ['Cybersecurity']],
  ['MTech', 'mtech_cloud', 'Cloud Computing & DevOps', ['Cloud Computing and DevOps']],
  ['MTech', 'mtech_ctm', 'Construction Technology Management'],
  ['BSc', 'bsc_analytics', 'Analytics'],
  ['BA', 'ba_psychology', 'Psychology'],
  ['BA', 'ba_economics', 'Economics'],
  ['BBA', 'bba_marketing', 'Marketing'],
  ['BBA', 'bba_retail', 'Retail'],
  ['BBA', 'bba_bfsi', 'Banking, Financial Services and Insurance', ['BFSI']],
  ['MBA', 'mba_ba', 'Business Analytics'],
  ['MBA', 'mba_innovation', 'Innovation & New Venture Management'],
  ['MBA', 'mba_dm', 'Digital Marketing'],
  ['MBA', 'mba_ib', 'International Business'],
  ['MBA', 'mba_mm', 'Marketing Management'],
  ['MBA', 'mba_fm', 'Financial Management'],
  ['BDesign', 'des_animation', 'Animation'],
  ['BDesign', 'des_game', 'Game Design'],
  ['BDesign', 'des_art', 'Game Art'],
  ['BDesign', 'des_industrial', 'Industrial Design'],
].map(([programme, id, label, aliases = []]) => ({ id, label, aliases, programmeIds: [programme], active: true }));

// This is the administrator-configured combination observed in the existing institution
// catalogue. Published website locations are verification leads, not approved mappings.
const approvedMappings = [{ campus: 'PUNE', school: 'btech_mtech', programme: 'MTech', branch: 'mtech_dsai', active: true, verificationStatus: 'verified' }];
const verificationLeads = [
  { campus: 'THANE', programme: 'BSc', branch: 'bsc_analytics', source: 'https://mssu.ac.in/b-sc-bachelor-of-science-in-analytics/' },
  { campus: 'THANE', programme: 'BA', branch: 'ba_psychology', source: 'https://www.mssu.ac.in/ba-psychology/' },
];

function initializeUniversityCatalogue(current) {
  const catalog = { ...current };
  const missing = [], existing = [], duplicates = [];
  const ids = {};
  for (const group of groups) {
    ids[group] = new Map();
    catalog[group] = [...current[group]];
    const approved = { campuses: seed.campuses, schools, programmes, branches }[group];
    for (const original of approved) {
      const candidate = { ...original, ...(group === 'branches' ? {
        programmeIds: original.programmeIds.map(id => ids.programmes.get(id)).filter(Boolean),
      } : {}) };
      if (group === 'branches' && !candidate.programmeIds.length) {
        duplicates.push({ group, label: candidate.label, reason: 'Programme identity requires review' });
        continue;
      }
      const matching = catalog[group].filter(row => row.id === candidate.id || (
        (group !== 'branches' || !row.programmeIds?.length || row.programmeIds.some(id => candidate.programmeIds.includes(id))) &&
        [row.label, ...row.aliases].some(value => [candidate.label, ...candidate.aliases].some(label =>
          normalizeAcademic(label) === normalizeAcademic(value)))));
      if (matching.length > 1) {
        duplicates.push({ group, label: candidate.label, reason: 'Multiple matching records', ids: matching.map(row => row.id) });
        continue;
      }
      if (matching.length) {
        const record = matching[0];
        if (group === 'branches' && record.programmeIds?.length && !record.programmeIds.some(id => candidate.programmeIds.includes(id))) {
          duplicates.push({ group, label: candidate.label, reason: 'Existing branch is linked to another programme', ids: [record.id] });
          continue;
        }
        // Keep labels, durations and status authored by the administrator. Fill approved
        // aliases and missing associations, leaving existing associations intact.
        const keys = new Set([record.id, record.label, ...record.aliases].map(normalizeAcademic));
        const aliases = [...record.aliases, ...candidate.aliases.filter(value => !keys.has(normalizeAcademic(value)) || !record.aliases.includes(value))];
        catalog[group][catalog[group].indexOf(record)] = { ...record, aliases: [...new Set(aliases)].slice(0, 20),
          ...(group === 'branches' && !record.programmeIds?.length ? { programmeIds: candidate.programmeIds } : {}) };
        ids[group].set(candidate.id, record.id);
        existing.push({ group, label: record.label });
      } else {
        catalog[group].push(candidate);
        ids[group].set(candidate.id, candidate.id);
        missing.push({ group, label: candidate.label });
      }
    }
  }
  catalog.mappings = [...current.mappings];
  for (const approved of approvedMappings) {
    const { campus, school, programme, branch } = approved;
    const mapping = { ...approved, campus: ids.campuses.get(campus), school: ids.schools.get(school),
      programme: ids.programmes.get(programme), branch: ids.branches.get(branch) };
    if (!mapping.campus || !mapping.school || !mapping.programme || !mapping.branch) continue;
    const id = [mapping.campus, mapping.school, mapping.programme, mapping.branch].join('~');
    const label = [campus, lookup(schools, school)?.label, programme, lookup(branches, branch)?.label].join(' · ');
    if (catalog.mappings.some(row => row.id === id)) existing.push({ group: 'mappings', label });
    else { catalog.mappings.push({ ...mapping, id }); missing.push({ group: 'mappings', label }); }
  }
  return { catalog, missing, existing, duplicates, verificationLeads };
}

module.exports = { initializeUniversityCatalogue };
