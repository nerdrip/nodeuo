// The same catalogue drives the cards and the outgoing action allow-list.
// Shard data may enable a row, never supply a command line or an image URL.
const rows = [
  ['ventures','Explore','Venture atlas','Choose a journey','Find activities by skill, time or party size. Collect endings and titles.', 'ventures/atlas'],
  ['puzzles','Explore','Puzzle trails','The clockmaker’s secret','Search Britain for a ship inside a lamp. Restore the lights, slide brass plates and read the pilot’s log.', 'ventures/puzzles'],
  ['below','Explore','The Bell Below','Story dive','Breathe carefully. Two seals open the drowned tower, three can save its keeper.', 'ventures/bell'],
  ['wildsong','Explore','Wildsong','Wildlife survey','Triangulate a cry, identify its owner and publish a field book.', 'ventures/wildsong'],
  ['crew','Explore','Lantern Crew','Solo and party','Call a vote, mark a rescue or race along a course of your own.', 'ventures/crew'],
  ['oaths','Explore','Adventurer oaths','Challenges','Choose a personal challenge for your next hunt.', 'ventures/oaths'],
  ['prospect','Towns','Prospect','Fossil hunting','Survey a claim, map gas pockets and recover a fossil.','ventures/prospect'],
  ['orchard','Towns','Orchard','Fruit trees','Grow a tree, tend its branches and pick your harvest.','ventures/orchard'],
  ['convoy','Towns','Convoy','Trade routes','Carry goods through town to the right merchant.','ventures/convoy'],
  ['masque','Explore','Masque','Deduction','Read the witnesses and unmask a thief in a crowded tavern.','ventures/masque'],
  ['lifeline','Explore','Lifeline','Rescue','Cross a disaster zone and bring stranded travellers home.','ventures/lifeline'],
  ['fair','Towns','Fair','Tournament','Start a festival and compete in the wind at the archery range.','ventures/fair'],
  ['orrery','Explore','Orrery','Skyship','Ride the star winds, chart the floating islands and bring a passenger home.','ventures/orrery'],
  ['deepways','Explore','Deepways','Changing dungeon','Take a lantern down a maze. Escape with relics before it burns out.','ventures/deepways'],
  ['vigil','Explore','Vigil','Night siege','Defend a sanctuary against a pack of shadow wolves.','ventures/vigil'],
  ['gmland','Explore','Green Acres','GM Land','Travel, summon creatures, test spells and build houses.', 'green-acres'],
  ['lab','Explore','Green Acres','GM Land','Visit a test station, from the stone arena to the sea trials.', 'green-acres'],
  ['dreamwalk','Explore','The sleeping library','Dreamwalking','Recover two runes and fold the path through a mirror.', 'astral-archive'],
  ['delve','Explore','The labyrinth','Dungeons','Enter a new maze and chart a route through its passages.', 'arcane-academy'],
  ['expedition','Explore','The drowned crossing','Guild expeditions','Sign on with two guild accounts and provision three crossings.', 'vesper-night'],
  ['tide','Explore','The Pale Meridian','Vesper Roads  ·  3076, 800','Carry timber and passengers, rescue sailors or answer a bell beneath the fog.', 'vesper-night'],
  ['vesper','Explore','The last lighthouse','Vesper  ·  2895, 676','Light the beacon before the tide turns. Bring a tinker and a black pearl.', 'vesper-dawn'],
  ['relics','Explore','A family legacy','Coastal archaeology','Trace coastal relics and pass an inheritance down through your family.', 'seven-ports'],
  ['society','Explore','The unmarked door','Secret societies','Find a cipher, attend an initiation or stand watch.', 'gallery-at-dusk'],

  ['photo','Create','Silverglass studio','Portraits & echoes','Make a tradable picture of a willing sitter, a landscape or six seconds of your own steps.', 'gallery-at-dusk'],
  ['orchestra','Create','The rehearsal hall','Bards','Join an ensemble nearby or conduct a score.', 'drawing-room'],
  ['dungeon','Create','The mapmaker’s desk','Dungeon design','Paint a maze, check every path and publish a shareable design code.', 'astral-archive'],
  ['university','Create','The lecture hall','University','Find a class in a player home, enrol or teach your own lesson.', 'arcane-academy'],
  ['house','Create','The drawing room','Architects & co-owners','Review changes to the current house draft together.', 'drawing-room','review'],
  ['garden','Create','The kitchen garden','Farming & husbandry','Tend a plot, cross-pollinate crops and supply a nearby market.', 'valley-at-dawn'],
  ['gazette','Create','A fresh edition','Printing press','Print a newspaper with local news on a blank scroll.', 'noticeboard'],

  ['hearth','Towns','The Seven Kitchens','Public tables','Tend a communal pot and serve a hot meal to a hungry artisan.', 'ventures/hearth'],
  ['townlife','Towns','The district ledger','Merchants','Check shopkeepers’ schedules and help the workshop.', 'seven-ports'],
  ['carnival','Towns','The Seven Bells','Travelling pageant','Find the carnival, listen and play the bells.', 'vesper-dawn'],
  ['wonders','Towns','A work in common','Civic wonders','Supply shared landmarks and use their public services.', 'green-acres'],
  ['council','Towns','Chamber of the Seven Ports','City government','Pledge your household, patrol the streets and vote on this week’s mandate.', 'seven-ports'],
  ['commission','Towns','The noticeboard','Player commissions','Post a journey or a crafting order. The board holds the reward until delivery.', 'noticeboard'],
  ['mentor','Towns','The harbour families','Apprenticeship','Meet the artisans of Vesper, Yew and Magincia and learn their secrets.', 'mentor'],
  ['ports','Towns','The port gazette','News & commerce','Read what changed at the docks and how local decisions affect merchants.', 'vesper-night'],

  ['heirlooms','History','Heirlooms','Museum tours','Trace the stories of keepsakes and explore public collections.', 'ventures/heirlooms'],
  ['legends','History','Every scar a story','Item legends','Start a history for a keepsake or put its record on display.', 'armory-leather'],
  ['museum','History','The public gallery','Museum','Browse other players’ keepsakes and memorials.', 'gallery-at-dusk'],
  ['guildchronicle','History','The guild register','Guild chronicle','Read entries shared with members of your guild.', 'mentor'],
];

export const activities = Object.freeze(rows.map(([command,group,label,kind,detail,image,args]) => Object.freeze({
  command,group,label,kind,detail,image,line:'['+command+(args?' '+args:''),
})));

export function shardActivities(negotiated, catalogue) {
  if (!negotiated || !Array.isArray(catalogue?.commands)) return [];
  const allowed = new Set(catalogue.commands.map(c=>c?.name));
  return activities.filter(row => allowed.has(row.command) && (row.command !== 'lab' || !allowed.has('gmland')));
}

export function searchActivities(offers,query='',group='All') {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return offers.filter(row => {
    if (group!=='All' && row.group!==group) return false;
    const words = [row.label,row.kind,row.detail,row.line,row.group].join(' ').toLowerCase();
    return tokens.every(token=>words.includes(token));
  });
}
