'use strict';
// What's new: the list of updates. The game shows it as a popup the first time someone opens it
// after an update, and any time from Title > What's new.
//
// To add an update: copy an entry to the TOP of the list and change it.
//   version: must be different from every other entry (the popup appears when the top version is
//            one this browser hasn't seen yet). Just count up: '1.6', '1.7', ...
//   date:    optional, shown next to the version.
//   title:   optional, one short line.
//   changes: one line of text for each change. Long lines wrap by themselves.
// Keep the commas and quotes as they are. An apostrophe inside a line needs a backslash: 'isn\'t'.
// Letters like c with a caron show as plain c (the game draws ASCII only).
G.CHANGELOG = [
  {
    version: '2.2',
    date: '2026-12-26',
    title: '',
    changes: [
      'keys and key doors come in 9 colors now: a key opens only the doors of its own color',
      'in the editor, press , or . to change the color of a key or a key door',
      'new help pages in the editor (H): every block is explained, and your left/right keys turn the pages',
      'no more medals on your own levels, only your best time',
    ],
  },
  {
    version: '2.1.1',
    date: '2026-12-26',
    title: '',
    changes: [
      'security fixes',
    ],
  },
  {
    version: '2.1',
    date: '2026-12-25',
    title: '',
    changes: [
      'you can log in with Discord now, if you want: Options, Cloud saves & Discord login',
      'cloud saves: upload your saves and download them on another computer',
      'a link code logs in a computer without opening Discord, for example at school',
      'testers on our Discord server get two special cosmetics',
      'admins can mess with an online game: low gravity, launches and more, mute them to make it stop',
      'the host can kick players on the Europe server too',
    ],
  },
  {
    version: '2.0.2',
    date: '2026-12-25',
    title: '',
    changes: [
      'online games are safer: fixed a problem in the game server',
      'the host of a peer-to-peer game can no longer pretend that it is another game',
      'in Options, moving to another row shows what that row does again, instead of the last message',
    ],
  },
  {
    version: '2.0.1',
    date: '2026-12-25',
    title: '',
    changes: [
      'textscape has a Discord server now, join it from Feedback on the title screen',
      'Feedback also leads to GitHub, where you can report a problem',
      'the host of a game can kick players: pick someone in the multiplayer menu and press Delete twice (not on the Europe server yet)',
      'when the host leaves an online game, the player who has been there longest becomes the host',
      'opening the game on a phone now says that it needs a keyboard',
      'links to the game show a picture and a short description',
    ],
  },
  {
    version: '2.0',
    date: '2026-12-24',
    title: '',
    changes: [
      'this update is experimental: a lot in it is new, so some things may still be unfair, break or change',
      'party games for 2 to 16 players: tag, infection and crown, pick Invite to a game in multiplayer or the pause menu',
      'patch run: random rooms that get harder, 3 lives and an upgrade after every room, clear all 53 to win',
      'run of the day: a patch run of 25 rooms, the same for everyone',
      'removed the daily challenge, its achievements and cosmetics now come from the run of the day',
      'a chase level, Signal Lost: outrun the static',
      'the chase and a level with the new blocks are on the new Extras page in the level select',
      'new blocks, also in the editor: portals, wind and blocks that blink on and off',
      'portals can be linked to each other in the editor, and wind has a force from 1 to 9',
      'the editor is less crowded, and pressing S in it copies a link to your level that you can send to anyone',
      'room times: see how far ahead or behind you are in every room, and practice a single room',
      '11 new achievements and 8 new cosmetics',
    ],
  },
  {
    version: '1.11.2',
    date: '2026-12-23',
    title: '',
    changes: [
      'new cosmetic: golden wings, get a gold medal on every main level to unlock them',
      'the silver lining achievement is now solid gold, silver medals don\'t count anymore',
      'removed the quicksilver dash trail',
      'cosmetics that move have physics now: the flag, halo, propeller, buddy, moon and others react when you run, jump, fall and dash',
      'the scarf follows the direction of your dash',
      'the cosmetics preview hops and dashes to show how they move',
    ],
  },
  {
    version: '1.11.1',
    date: '2026-12-23',
    title: '',
    changes: [
      'race invites: pause in a level and choose Invite to a race, everyone in your game gets a notification',
      'races can have up to 16 players, the first one through the level wins',
      'you can race on levels you made yourself too, the others get the level when they join',
      'lights out, flashbulb and upside down dailies run a lot faster now',
      'removed pets and themes, you get back the * you spent on them',
      'added 15 new cosmetics: hats, death effects, dash trails, respawn effects and dust',
      'fixed the wizard and santa hats turning upside down when you face left',
      'removed copying and pasting ghosts, the ghost of your own best run is still there',
    ],
  },
  {
    version: '1.11',
    date: '2026-12-23',
    title: '',
    changes: [
      'rebuilt all 20 main levels, they are harder and have moving platforms, side springs, keys and switch blocks now',
      'what you unlocked stays unlocked, but best times and collectibles start over',
      'daily challenge: two new ones every day with a twist, each stays open for 7 days',
      'endless climb: climb as high as you can before the static gets you',
      'medals for fast times, and a ghost of your best run to race against',
      'copy your ghost in the level select and send it to a friend',
      'mirror levels: beat a level to play it flipped',
      'multiplayer: race the others from the pause menu, and emotes on 1-6',
      'cosmetics shop: spend the collectibles you find, with over 70 new hats, effects, pets and themes',
      'added 54 achievements, some give you extra * for the shop',
      'new title screen, and the new objects are in the level editor too',
    ],
  },
  {
    version: '1.10',
    date: '2026-12-15',
    title: '',
    changes: [
      'reworked the main levels and added more, there are 20 now',
      'please give feedback on the levels on github: github.com/textscape-game',
      'beating a level without assists unlocks the next one, so everyone starts again at level 1',
      'level select now has pages, your own levels are on the last one',
      'added Options > Display > Other players: how transparent other players are in multiplayer',
      'fixed crumble blocks not breaking when you jump off them right away',
    ],
  },
  {
    version: '1.9',
    date: '2026-12-13',
    title: '',
    changes: [
      'added a second online server, Europe (SI), now the default (Render (US) stays as a backup)',
      'pick a server on the Multiplayer screen, joining with a code finds the game on either one',
      'fixed hosting failing with some ad blockers while the server was waking up',
      'added cosmetics: things to wear on your @ and death effects, picked on the new Cosmetics screen (title and pause menu)',
      'cosmetics are unlocked by achievements and other players can see them in multiplayer',
      'the first two: ears (beat a custom level without assists) and shatter (beat every main level without assists)',
      'primary and secondary color moved from Options to the Cosmetics screen',
      'the chat key now also shows the last 100 messages, scroll with the arrows, page up/down or the mouse wheel',
      'added Options > Hold jump to grab: in the air, holding jump also holds grab',
      'fixed deleting a room in the editor',
    ],
  },
  {
    version: '1.8',
    date: '2026-12-12',
    title: '',
    changes: [
      'the game moved to textscape-game.github.io',
      'the old address forwards here and brings your saves along',
    ],
  },
  {
    version: '1.7',
    date: '2026-12-12',
    title: '',
    changes: [
      'removed the pause when taking a dash crystal',
      'crystals now use the secondary color',
      'options are now sorted into groups',
      'added a dash/grab counter',
      'the controls bar shows the keys you use and can be turned off',
      'other players show their after-dash color in multiplayer',
      'local copies can only play multiplayer with other local copies',
    ],
  },
  {
    version: '1.6',
    date: '2026-12-12',
    title: '',
    changes: [
      'reworked color and color after a dash into primary and secondary color',
      'primary and secondary color now apply across the ui',
      'made the death block hitbox more forgiving',
      'removed the pause when dashing with shake on for more consistent gameplay',
    ],
  },
  {
    version: '1.5',
    date: '2026-12-12',
    title: '',
    changes: [
      'added export/import saves (keeps track of everything instead of the previous settings-only saves)',
    ],
  },
  {
    version: '1.4',
    date: '2026-12-12',
    title: 'Checkpoints, a block font and a roomier editor',
    changes: [
      'New tile: the checkpoint flag. Touch it and you come back there after a death, until you leave the room.',
      'New tile: the death square, a red #. It kills from every side, like spikes.',
      'Options > Font: a new block font, chunky letters with a 3D edge. Its shapes don\'t match the hitboxes exactly.',
      'Options > Screen shake: turns off the shaking and the short freeze when you dash, die or hit a spring.',
      'Editor: the mouse wheel zooms, Z shows the whole room, and the view moves with the arrows, middle drag or Space + drag.',
      'Editor: tiles come in numbered groups. Press a group\'s number, then the tile\'s number.',
      'Editor: X picks the eraser, and the help page (H) is easier to read.',
    ],
  },
  {
    version: '1.3',
    date: '2026-12-12',
    title: 'Host your way, take your settings along',
    changes: [
      'Multiplayer: left/right on "Host a game" picks a private, public or peer-to-peer game.',
      'If the online server can\'t be reached, hosting now stops and tells you, instead of switching to peer-to-peer by itself.',
      'Options > Export / Import settings: your options, colors, keys and multiplayer name in one file.',
      'Editor: renaming rooms and levels uses the game\'s own text box.',
      'Fixed: running the self-test from the pause menu no longer drops the level you were playing.',
    ],
  },
  {
    version: '1.2',
    date: '2026-12-11',
    title: 'Livelier multiplayer',
    changes: [
      'You can see other players\' dust, dash trails, deaths, squash and slant.',
      'Chat has its own key in Options > Controls (T or Enter), and works on the Multiplayer screen too.',
      'Controls: Backspace while choosing a key leaves that slot empty.',
      'You get a notice when someone joins your level or starts playing one.',
      'Peer-to-peer: you\'re told when someone else takes over as host, and the host is marked in the player list.',
      'A game closes as soon as its last player leaves.',
    ],
  },
  {
    version: '1.1',
    date: '2026-12-11',
    title: 'One website',
    changes: [
      'Hosting from the website uses the online server: 4-letter codes and a list of public games.',
      'Invite links that use the server\'s address open the game\'s website.',
    ],
  },
  {
    version: '1.0',
    date: '2026-12-11',
    title: 'Textscape is online',
    changes: [
      'The first version on the web: 8 levels, a level editor, options and assists, and online and peer-to-peer multiplayer.',
    ],
  },
];
