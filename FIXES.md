# What's fixed over WestPlay 2.4.1

Written from descriptions of the bugs; nothing is taken from WestPlay 3.

## Maps and routes
- Turns before a ferry said "now" all the way to it.
- The arrival pill left out your next stop when a ferry came after it.
- Go and Add Stop could stay greyed out for ever.
- A map that couldn't be read for a moment stayed missing.
- A bus mod that calls itself a map stopped your map from being prepared.
- Truck, trailer, sound and paint job mods and DLCs had your map prepared again.
- Prepared maps were deleted while the game's drive was unplugged or OneDrive was offline.

## Music
- Apple Music and YouTube Music got quieter each time you opened and closed the game's menu quickly.
- YouTube Music's shuffle and repeat went back off after about 3 seconds.
- YouTube Music's first song started at full volume.
- YouTube Music's Sign Out couldn't be pressed.
- Apple Music's previews were silent when signed out.
- Apple Music said you were signed out while it was still starting.
- Signing out of Apple Music said a song couldn't be played a few seconds later.

## Screen
- 7" Scania: YouTube's time wrapped and its last button fell off the edge.
- 7" Scania: the keyboard sat too high.
- 7" Scania: Maps' arrival bar covered part of the speed.
- The speed limit and speed stayed small with a large Text Size.
- The truck's own screen showed through the black corners as the look changed.
- Your own icons could go missing until a restart.
- The cursor's colour was wrong over black, and any colour without blue.
- Safari showed another site's text as if it were your search.
- Settings, history and searches were saved many times a second.

## Keys, setup and companion
- A key held as you began typing (the brake) stayed held in the game.
- Choosing a keybind could forget Shift, Ctrl or Alt.
- The screen's key could be set to a key a keybind already had.
- Installing now waits for the game to be closed.
- The plugin couldn't be installed while another program held its helper.
- A failed install now says which file, and why.
- WestPlay said the game ran as administrator when it didn't.
- Adding an icon set again made a copy ("Icons (2)").
- Icon sets counted "of 10" when there are 13.

## Added in the second round
- A route to a place just ahead drove off and came back round. The game's own GPS takes you there now.
- A game update that changes one truck's screen no longer stops the setup of every other truck.
- Another overlay (Discord's, for one) and WestPlay calling each other round and round is stopped before it can crash
  the game. The missing picture some overlays cause isn't covered.
- WebView2's "This page is having a problem" in setup: the likely cause is taken out (a guess, not confirmed).
- TruckersMP's other players are no longer read while no map shows.
- Starting WestPlay twice brings its window up instead of showing a message.

## Added in the third round
- White chips across a motorway's or main road's grey where a smaller road crosses it. Your maps are prepared again once
  for this.
- Preparing a map with hundreds of map mods ran out of memory: very large lakes and seas are now worked on one at a
  time, and the largest take half the memory.
- The game's picture was never seen when another program's DLL (a winmm.dll, for one) was in the game's plugins folder.
- A thin line of the truck's own screen at the edges of the picture (7" Scania's bottom, the DAF's sides, and others).
- TruckersMP's map was still prepared after TruckersMP was uninstalled.
- In a coach with the tablet, music sounded as if you were inside from an outside camera.
- After a truck with the tablet, the next truck didn't show its brand's logo the first time.
- A dashboard mod that can't be opened could have the game's dashboard put over it.
- A browser left running by a crash could keep the engine from starting. It's ended now.
- If the game doesn't run with DirectX 11, the window and the checklist say so, and how to change it.
- Fixed from this build's last version: the Truck app forgot its deliveries, trip and switches after a restart.

# Settings, Games, Clock and Tools while driving (new)
They shut above 9 mph (14 km/h) and open again below 5 mph (8 km/h), as you left them. The voice assistant can still set
a timer. Everything else stays usable.

# Clock, Games and Tools (new)
- Clock: the game's time and the real time in large figures, up to 6 timers, a stopwatch, alarms by real or game time,
  and a sleep timer that stops your music. Timers and alarms are spoken, also with the app closed.
- Games: 2048, Four in a row, Mines, Pairs and Snake, with your best scores. All played with the mouse.
- Tools: a calculator, a converter (km and miles, liters and gallons, and more), and notes you can tick off.

# Installation checklist (new)
WestPlay's window, Setup, at the top: its files, the plugin and truck screens in each game, the connection to the game,
the map, and what the voice assistant and the radio need. It looks as WestPlay opens and as the game starts or closes. If
a part is missing or from another version, a warning comes up with Fix it.

- Fixed: a new test build with the same version number left the old plugin in the game. It's put in by itself now.

# Truck app and helpers (new)

- Drive: your speed on a dial with the limit marked, gear, engine speed, cruise control and lamps.
- Truck: fuel, AdBlue, engine heat, air pressure, battery, odometer, time left before you must rest, and damage.
- Job: cargo, route, pay, weight, when it's due and the time you have to spare.
- Trip: a driving score from 0 to 100 (hard braking, speeding and damage lower it), distance, times, speeds and fuel.
- Log: your last 50 deliveries, a chart of what they paid, and totals. It counts from the first time you use it.
- Records: your best job, longest job and more, and 17 achievements.
- Helpers: switches for the ones below.

Spoken helpers. Only "Rest and fuel" is on at first; one button turns them all on:

- Directions, speeding (from the limit, or 5, 10 or 15 km/h over), rest and fuel, truck warnings (new damage, a hot
  engine, low air, the parking brake, no headlights at night), a turn signal left on, jobs, rain, a greeting as you start
  the engine, and a reminder to stretch after 2 hours of playing.

Your music gets quieter while a helper speaks. Other helpers: music a little louder at speed, the radio on as you start
the engine, dim at night, and a truck card on the Dashboard where there's room.

Also new:

- Maps: press the star on a place to save it. Saved places are at the top of the search. Recents can be cleared.
- Radio: Recent stations, and Songs, a list of what the stations said they played.
- Start with Windows (Truck Screen > Options).
- More to say: "Give me a briefing", "How's my driving", "What am I hauling", "How far is the next gas station", "Set a
  timer for ten minutes", "Stop the music in thirty minutes", "Take me home", "Take me to" a saved place, "Play" a
  favorite station, "What song is this" (radio), "Save this station", "Turn on all helpers", "Dark mode", "Tell me a
  joke", "Flip a coin", "Say that again".

Lighter on your PC:

- The map stops drawing while nobody can see the screen: outside cameras, the game's menu, or the game minimized.
- When the game drops under 38 frames a second for a while, TruckPlay draws less until it's back over 48. This needs
  Frame rate on automatic (Truck Screen). If you cap your game at 30, choose 30 there instead.
- Animations stop too while nobody can see the screen, and the Clock, Games and Tools load only when you open them.
- The radio's hidden player closes 3 minutes after you stop it, and gives its memory back.

# Radio (new)
A Radio app on Home. ETS2 and ATS tabs: the games' own internet stations. Search finds any station by name (from
radio-browser.info, a free directory), or type a station's address. Press a star to keep a station in Favorites. It shows
the song when the station says it, plays through the truck's speakers, and works with the volume and play/pause keys,
the Dashboard and the voice assistant ("Play the radio", "Next station"). Turn the game's own radio off meanwhile.

If a game's tab is empty: open the radio in that game once and update its list of internet stations.
Stations that only come in pieces (HLS, .m3u8) aren't played.

# Voice assistant (new)
Press Left Alt + 6 in the truck, wait for "Listening", then speak. The key, the microphone and whether it answers aloud
are in WestPlay's window, under Controls. It uses Windows' own speech recognition: English, offline, and only listening
after the key. Your music waits meanwhile.

- Stops: "Add a gas station to my route", "Service area onto my route", "Find a hotel", "I need a repair shop".
- Cities: "Take me to Berlin", "Add Berlin to my route".
- Questions: "What's my ETA", "How far is it", "How much fuel do I have", "What's the weather", "What's the speed limit",
  "Will I be on time", "Where am I", "What time is it".
- Apps: "Open Spotify", "Open maps", "Go home".
- Music and screen: "Pause", "Next song", "Louder", "Brighter".
- "Cancel route", "Never mind", "What can I say".

If it says Windows has no English speech recognition: Windows Settings > Time & language > Language & region, add English
with its Speech option. If it can't hear you: Privacy & security > Microphone, let desktop apps use it.

# New features
- Low fuel in Maps: how far you can still go, orange from 200 km, red from 80 km.
- Volume step: 1, 2, 5 or 10% (Controls).
- Frame rate: automatic, 30 or 60 (Truck Screen).
- Start minimized, and keep in the system tray (Truck Screen).
- Block YouTube ads on or off (Truck Screen). Restart WestPlay after changing it.

# Less work for your PC while you drive

- The map and the truck's arrow are drawn in the same picture now. The arrow used to come one picture early, so in Light mode
  TruckPlay made 60 pictures a second with only 30 new ones among them. It makes 30 now, and the arrow no longer runs ahead.
- The arrow is only placed again when it moves on the screen: 1 or 2 style changes a second while driving, down from 60.
- If your graphics card falls behind, the Light mode map skips every other picture so it can catch up.
- In the game itself, TruckPlay remembers which of the game's textures aren't its own. It asked Windows about them again at
  each use, which could be thousands of times a frame at 1920 x 1080. Its own check takes 0.05 ms for 5000 uses, down from
  0.2 to 0.3 ms, and the questions to Windows come on top of that.
- The list of the game's textures (`textures.txt`) is only written when a new kind shows up, not every 300 frames.
- With no game running, TruckPlay looks round 40 times a second, not 250 (1000 without Light mode).
- TruckPlay's window lets go of its preview after 20 seconds behind another window, about 40 to 60 MB in a test, and loads it
  again as you come back. In Light mode the preview is light too, and doesn't float.
- Best looking (and 60 a second without Light mode) really moves the map 60 times a second now. It was 30 on a 60 Hz screen.
  Balanced stays at 30.

None of this could be timed in the real game.

# Performance levels, and a lighter start

- Truck Screen has Performance at the top: Lightest, Light, Balanced and Best looking, one press each. The single switches
  are still below it.
- After an FPS test, Tools offers the next level: a lighter one if TruckPlay costs your game a lot, a better looking one if
  it costs nothing and the game runs at 50 FPS or more. One press changes it. Test again and it shows both results.
- Only the language you use is loaded, not all 43. The truck screen's code went from 2.2 MB to 1.5 MB and the window's from
  1 MB to 130 KB. In a test browser the truck screen's page came up about 10% sooner and the window's 23% sooner, with 2 MB
  and 3 MB less memory.

# Zoom, cursor size and Scanari

- Zoom, 80% to 160%, makes everything on the truck's screen larger or smaller: icons, text, the map and websites. It's in
  Settings, Appearance on the truck's screen, and on the Truck Screen page of TruckPlay's window. Text Size goes on top of it.
  From 145% the sidebar shows two apps instead of three.
- Cursor size, 75% to 200%, in the same places. It also grows with Zoom.
- Website size, 60% to 200%, in Settings, Scanari. It's on top of Zoom, for every site.
- The voice assistant knows "make everything bigger" and "make everything smaller".
- Safari is called Scanari now, in every language. The voice assistant opens it by either name.
- The map is drawn at the screen's own pixels at any zoom, so it stays sharp.

# See what TruckPlay costs, and send a report

- Tools has an FPS test. Press Start while parked, then drive for about two minutes. It measures your game with the map shown
  and with the screen black, by turns, and says how many FPS TruckPlay costs. It waits while you're stopped or paused. A frame
  limit or V-Sync can hide the difference.
- Truck Screen has Map sharpness: Automatic, Sharp, Balanced or Fast.
- About has "Save a report": one file on your desktop with the details and both logs. Your Windows user folder is left out of it.

# Quicker start and quicker maps

After you press OK on the game's question about advanced SDK features, the game stands still while the plugin starts.
That's shorter now:

- TruckPlay runs the plugin's helper program itself, 3 seconds after TruckPlay opens, and keeps its answer. The plugin used
  to run it at every start of the game. Open TruckPlay before the game for this to count the first time.
- The plugin finds its places in the game's code about 14 times faster, and remembers them until the game updates.
- `plugin.log` (Documents\WestPlay\logs) has a line "started in ... ms" saying how long each step took.

Preparing the map:

- It uses the whole processor now, after everything else running on the PC. "Prepare maps faster" on the Map page turns that
  off.
- The slowest parts were rewritten: which road a junction's ground belongs to took 65 ms in a test junction and takes 2.4 ms.
- The bar moves in smaller steps and says about how long is left.
- Outlines have fewer corners (up to 15 cm off, half a pixel at the closest zoom), so the map is lighter to draw.

Your maps are prepared again once with this build. None of this could be timed in the real game.

# Light mode (for weaker PCs)

On by default. Turn it off in WestPlay's window: Truck Screen > Light mode. The map's smoother edges come back at the next
start.

- Glass is flat: no blur or bending worked out behind it.
- The map is drawn at 80% of its size and stretched, 65% while the game is short of frames. It looks a little softer.
- Roads on the map have no soft shadow, and far-off parts are simpler.
- Flat buildings are drawn without their walls, which can't be seen from above.
- The map is drawn about 30 times a second, without 3D buildings (the Map page's Buildings switch does nothing meanwhile).
- At most 40 frames a second go to the game, not 60, unless you choose a frame rate.
- WestPlay checks the game 250 times a second at most, not 1000 (40 with no game running).
- Truck speakers use simple left and right placing, not 3D sound.
- Music apps give memory back while they're off the screen.

In either mode, the map asks far less of the graphics card: 93 draws a frame in a made-up city, down from 598. Nearly all of
them had been marking the map's tiles again for every layer, seen or not. Light mode took 57 ms a frame there instead of 136
(a processor doing the graphics card's work, so only the difference between them says anything).

In either mode, WestPlay's own wallpapers are 1920 x 1080, not 4K: about 25 MB less each once open.

# Not fixed yet

- Maps' Go and Add Stop in ETS2 1.57. This needs that version of the game to work out, and newer versions are fine.
- "Failed to kill WestPlay" with AMD's software comes from WestPlay's installer. This build has none, so it can't happen.
- Some trucks whose speakers depend on their cab play plain stereo until the game next saves.
- What's new in WestPlay 3 (its new look, HaulMP, more ATS trucks and maps) isn't in this build. Those are features, not
  bugs.

None of the third round's fixes could be tried in the game itself.
