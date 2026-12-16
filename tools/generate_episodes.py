"""Generate Breaking Bad episode template sheets for the writers' room.

Reads original/continuity.json, lore/casting-board.md, and (when present locally)
wiki/local/breakingbad.sqlite3 for factual airdate and credited-cast metadata.
Never overwrites existing episode sheets unless --force is passed.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import unicodedata
from contextlib import closing
from pathlib import Path

from writing import STARTED
from import_wiki import COMMENT, DATABASE, HEADING, ROOT

EPISODES_DIR = ROOT / "episodes"
CONTINUITY_PATH = ROOT / "original" / "continuity.json"
CASTING_BOARD_PATH = ROOT / "lore" / "casting-board.md"

SINGLE_CREDIT = re.compile(
    r"^\**[ \t]*\[\[([^\]|#\n]+)(?:\|[^\]\n]+)?\]\]\s+as\s+"
    r"\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\](.*)$",
    re.MULTILINE,
)
COUSINS_CREDIT = re.compile(
    r"^\**[ \t]*\[\[([^\]|#\n]+)\]\]\s+and\s+\[\[([^\]|#\n]+)\]\]\s+as\s+\[\[The Cousins\]\](.*)$",
    re.MULTILINE,
)
AIRDATE = re.compile(r"^\|\s*airdate\s*=\s*(.+)$", re.MULTILINE | re.IGNORECASE)

# Seeded initial riffs from breaking-bad-alternate-universe.md, decisions/, and parody/scripts/.
# Only real ideas already discussed in the project are seeded here so writers can build from them.
SEEDED_RIFFS: dict[str, dict] = {
    "bb-s01e01": {
        "premise": "Establish the deadpan prestige tone colliding with our recast universe: Walt Jr.'s silent Cavill/Momoa swap, Steven Seagal's mumbling Gomez, Eugene Levy's Bogdan eyebrows, and Paul Rudd's eerily plausible Jesse.",
        "acts": {
            "Act I": [
                "Breakfast / toast beat: introduce **Henry Cavill** as Walt Jr. in the kitchen, then cut straight to **Jason Momoa** on the exact same crutches in the hallway while Skyler hands him toast without noticing (see `walt-jr-switch.fountain`).",
                "Car wash quit scene: **Eugene Levy's Bogdan** — play up the eyebrows as an unstoppable force of nature.",
            ],
            "Act II": [
                "DEA ride-along: **Steven Seagal's Gomez** mumbles every single briefing line while Hank constantly yells *\"WHAT?!\"*",
                "Alternate variant note: if Bryan Cranston ever stays Walt in a bonus cut, **Frankie Muniz's Jesse** triggers an immediate *Malcolm in the Middle* reunion.",
            ],
        },
        "gags": [
            "`walt-jr-swap` (Setup) — Cavill in kitchen → Momoa in hall, same crutches, zero acknowledgement.",
            "`seagal-gomez` (Setup) — First mumbling DEA exchange with Hank.",
            "`bogdan-eyebrows` (Setup) — Eugene Levy's eyebrows steal the A1A Car Wash scene.",
            "`rudd-slappa-da-bass` (Setup) — Establish Paul Rudd's surprisingly grounded Jesse.",
        ],
        "gaps": [
            "Pick a cold-open Teaser gag for the desert RV emergency (Peter Dinklage vs. Terry Crews vs. Bill Nye Walt).",
            "Decide which Hank variant opens the series (Verne Troyer, Dr. Phil + outro theme, or Howie Mandel).",
            "Slot a pitch for Skyler (Ellen DeGeneres / Martha Stewart) and Marie (Queen Latifah / Rosie O'Donnell) at Walt's 50th birthday.",
        ],
        "links": [
            "[Decision 001 · Walt Jr. Dual Casting](../../decisions/001-walt-jr-dual-casting.md)",
            "[Decision 003 · Hank Casting Variants](../../decisions/003-hank-casting-variants.md)",
            "[Draft Script · walt-jr-switch.fountain](../../parody/scripts/walt-jr-switch.fountain)",
            "[Side-by-Side Review · walt-jr-switch.json](../../parody/reviews/walt-jr-switch.json)",
        ],
    },
    "bb-s01e02": {
        "premise": "Krazy-8 wakes up in the basement — setting up the impossible physical logistics of locking Dwayne \"The Rock\" Johnson to a support pole.",
        "acts": {
            "Act II": [
                "Setup for `krazy-8-neck`: Peter Dinklage's Walt tries to measure a standard commuter bicycle lock against The Rock's massive neck.",
            ],
        },
        "gags": [
            "`krazy-8-neck` (Setup) — Establishing the bicycle lock problem before the big S01E03 confrontation.",
        ],
        "gaps": [
            "Riff on Skyler tracking down Paul Rudd's Jesse over the phone call.",
            "Riff on the bathtub acid disaster with our recast Walt & Jesse.",
        ],
        "links": [
            "[Decision 005 · Krazy-8 Neck vs. Bike Lock](../../decisions/005-krazy-8-neck-lock.md)",
        ],
    },
    "bb-s01e03": {
        "premise": "The basement sandwich conversation collides with Dwayne \"The Rock\" Johnson's sheer neck circumference (or Michael Peña's wildly detailed Tampico Furniture tangent).",
        "acts": {
            "Act II": [
                "**The Rock variant (Ged):** Opposite Peter Dinklage's Walt, the bicycle lock barely fits around The Rock's neck — cutting the crustless-sandwich heart-to-heart hilariously short.",
                "**Michael Peña variant (AI):** Krazy-8 launches into an absurdly specific Tampico Furniture story and somehow remembers what everybody ordered for lunch.",
            ],
        },
        "gags": [
            "`krazy-8-neck` (Payoff) — Bike lock vs. The Rock's neck; preserve or relocate Walt's moral turning point.",
        ],
        "gaps": [
            "Resolve [Decision 005](../../decisions/005-krazy-8-neck-lock.md): if the bike-lock gag cuts the scene short, how does Walt still cross his first dark moral line?",
            "Riff on the Gretchen flashback (Julia Louis-Dreyfus) about the chemical composition of the human body.",
        ],
        "links": [
            "[Decision 005 · Krazy-8 Neck vs. Bike Lock](../../decisions/005-krazy-8-neck-lock.md)",
        ],
    },
    "bb-s01e05": {
        "premise": "Elliott's birthday party (David Schwimmer + Julia Louis-Dreyfus) meets the talking-pillow family intervention — prime territory for Dr. Phil's Hank.",
        "acts": {
            "Act I": [
                "**Elliott (David Schwimmer, AI):** Spends the whole party agonizingly over-explaining why Walt's gift was actually super thoughtful.",
                "**Gretchen (Julia Louis-Dreyfus, AI):** Keeps holding an uncomfortably bright smile at dinner long after everyone else has stopped.",
            ],
            "Act III": [
                "**Dr. Phil Hank variant (Ged):** Turns the talking-pillow intervention into a full daytime-TV confrontation, closing the scene abruptly with the Dr. Phil outro theme.",
            ],
        },
        "gags": [
            "`dr-phil-hank` (Showcase) — The talking-pillow intervention is literally built for Dr. Phil.",
        ],
        "gaps": [
            "Slot a Badger (Brian Redban / Post Malone) riff for the desert RV cook with Jesse.",
            "Riff on what happens to the intervention if Verne Troyer is canon Hank instead of Dr. Phil.",
        ],
        "links": [
            "[Decision 003 · Hank Casting Variants](../../decisions/003-hank-casting-variants.md)",
        ],
    },
    "bb-s01e07": {
        "premise": "Marie's stolen baby-shower tiara sparks a sister showdown (and prime Dr. Phil intervention material) alongside Tuco's chaotic junkyard deal.",
        "acts": {
            "Act II": [
                "**Dr. Phil Hank variant (Ged):** Confronts Marie (Queen Latifah / Rosie O'Donnell) about her shoplifting habit; cue the Dr. Phil outro theme.",
            ],
            "Act IV": [
                "Junkyard deal with Tuco (Nicolas Cage or Noel Gugliemi) — establish our Salamanca family tone!",
            ],
        },
        "gags": [
            "`dr-phil-hank` — Marie shoplifting confrontation.",
            "`cage-hector-bell` / Salamanca family — Early Tuco energy check.",
        ],
        "gaps": [
            "Decide Tuco's actor in [Decision 006](../../decisions/006-salamanca-casting-rule.md) and write the junkyard shock beat.",
            "Riff on Ellen DeGeneres / Martha Stewart Skyler returning the stolen tiara to the jewelry store.",
        ],
        "links": [
            "[Decision 003 · Hank Casting Variants](../../decisions/003-hank-casting-variants.md)",
            "[Decision 006 · Salamanca Casting Rule](../../decisions/006-salamanca-casting-rule.md)",
        ],
    },
    "bb-s02e02": {
        "premise": "Trapped in Hector's desert house with Tuco — debut of Nicolas Cage's unmistakably erratic bell cadence (or the All-One-Actor Salamanca family).",
        "acts": {
            "Act I": [
                "**Hector (Nicolas Cage / Noel Gugliemi):** Hector somehow communicates peak Nicolas Cage vocal cadence purely through the rhythm and intensity of his wheelchair bell.",
            ],
            "Act III": [
                "If both Tuco and Hector are played by the same actor (Nicolas Cage or Noel Gugliemi), play their desert-house interactions completely straight.",
            ],
        },
        "gags": [
            "`cage-hector-bell` (Setup) — First Hector bell scene; bell still needs to pass real plot info.",
        ],
        "gaps": [
            "Riff on Verne Troyer / Dr. Phil Hank pulling up to Hector's house and facing Tuco.",
            "Keep Walt & Jesse's escape clean so Hank still doesn't realize they were there.",
        ],
        "links": [
            "[Decision 006 · Salamanca Casting Rule](../../decisions/006-salamanca-casting-rule.md)",
        ],
    },
    "bb-s02e03": {
        "premise": "Fugue state aftermath, Hector's DEA interrogation bell-off, and Wendy supplying Jesse's motel alibi.",
        "acts": {
            "Act II": [
                "**Wendy (Jennifer Coolidge, AI):** During Hank's questioning, Wendy derails the motel alibi into an impassioned monologue about the subtle differences between root beer brands.",
                "**Hector DEA interrogation:** Nicolas Cage rings the bell in full courtroom drama cadence before giving the DEA nothing.",
            ],
        },
        "gags": [
            "`cage-hector-bell` (Callback) — DEA interrogation room bell performance.",
        ],
        "gaps": [
            "Riff on Walt's grocery-store fugue state with Peter Dinklage / Terry Crews.",
            "Riff on Walt's private confession to the psychiatrist vs. what Skyler hears.",
        ],
        "links": [
            "[Decision 006 · Salamanca Casting Rule](../../decisions/006-salamanca-casting-rule.md)",
        ],
    },
    "bb-s02e05": {
        "premise": "Jesse moves in next door to Jane (Danny DeVito in a wig or Aubrey Plaza) and assembles his street crew (Badger, Skinny Pete, Combo).",
        "acts": {
            "Act I": [
                "**Jane debut:** Either **Danny DeVito in a wig** (Ged) played 100% sincerely as Jesse's cool alt-girl landlord, or **Aubrey Plaza** (AI) making Paul Rudd's Jesse immediately regret saying *\"yo\"* with a single stare.",
            ],
            "Act II": [
                "**Street crew huddle:** Paul Rudd's Jesse briefs **Post Malone / Brian Redban** (Badger), **Pete Davidson** (Skinny Pete), and **Gabriel Iglesias** (Combo — who does a flawless impression of Badger right in front of Badger).",
            ],
        },
        "gags": [
            "Combo (Gabriel Iglesias) doing Badger's voice right to his face (AI pitch).",
        ],
        "gaps": [
            "Decide between Danny DeVito-in-a-wig Jane vs. Aubrey Plaza Jane (or keep both as tagged variants while riffing).",
            "Riff on Hank's hidden panic attacks after Tuco.",
        ],
        "links": [],
    },
    "bb-s02e06": {
        "premise": "Jesse's chaotic trip to recover stolen money from Spooge — featuring Charlie Day earnestly negotiating with the stolen ATM.",
        "acts": {
            "Act II": [
                "**Spooge (Charlie Day, AI):** Treats the stolen ATM like a stubborn business partner and launches into full *Always Sunny* negotiations with the machine.",
            ],
            "Act III": [
                "**Gretchen (Julia Louis-Dreyfus, AI):** Confronts Walt at lunch about his payment lie while maintaining an impossibly polite smile.",
            ],
        },
        "gags": [
            "Charlie Day negotiating with the ATM (AI pitch) — preserve Jesse's genuine care for the kid and the wild street rumor that follows.",
        ],
        "gaps": [
            "Make sure the ATM comedy bit still leaves Jesse shaken and unintentionally building a ruthless street reputation.",
        ],
        "links": [],
    },
    "bb-s02e07": {
        "premise": "Skyler returns to Ted Beneke's office (Alan Partridge / Rick Grimes / Tim Robinson), while Hank heads to El Paso.",
        "acts": {
            "Act I": [
                "**Ted Beneke debut:** Test our three wildly different Ted personas — **Steve Coogan as Alan Partridge** (Ged), **Andrew Lincoln as Rick Grimes** (Bradymac), or **Tim Robinson** (AI) running a New Mexico fabrication company.",
            ],
            "Act II": [
                "**El Paso DEA:** Contrast Hank's rising panic with **Steven Seagal's Gomez** still mumbling back in Albuquerque.",
            ],
        },
        "gags": [
            "`seagal-gomez` — DEA banter before/during Hank's El Paso stint.",
        ],
        "gaps": [
            "Pitch a parody version of the *Negro y Azul* narcocorrido music video!",
            "Pick which Ted Beneke persona plays best opposite Ellen DeGeneres / Martha Stewart's Skyler.",
        ],
        "links": [],
    },
    "bb-s02e08": {
        "premise": "Saul Goodman enters the show (Jonah Hill or Andrew Friedman's Uncle Jack) to bail out Badger.",
        "acts": {
            "Act I": [
                "**Saul debut:** Either **Jonah Hill** (Bradymac) bringing frantic fast-talking sleaze, or **Andrew Friedman as Uncle Jack** (Bradymac) nervously obsessively inspecting everyone's hands during Badger's legal consultation.",
            ],
        },
        "gags": [],
        "gaps": [
            "Riff on Saul's strip-mall commercial and his unannounced visit to Walt's classroom.",
            "Riff on Jimmy In-'N-Out taking the fall as fake Heisenberg.",
        ],
        "links": [],
    },
    "bb-s02e10": {
        "premise": "Walt's grim pool celebration tests the Walt Jr. Cavill/Momoa swap under genuine emotional discomfort.",
        "acts": {
            "Act II": [
                "**Pool tequila beat:** Keep Junior's real discomfort with Walt and Hank's rivalry — even if Henry Cavill takes the first shot and Jason Momoa throws up in the pool two cuts later.",
            ],
        },
        "gags": [
            "`walt-jr-swap` (Escalation) — Swap mid-party while keeping the emotional awkwardness intact.",
        ],
        "gaps": [
            "Riff on Walt's hardware-store \"Stay out of my territory\" moment with Peter Dinklage / Terry Crews.",
        ],
        "links": [
            "[Decision 001 · Walt Jr. Dual Casting](../../decisions/001-walt-jr-dual-casting.md)",
        ],
    },
    "bb-s02e11": {
        "premise": "Gilbert Gottfried debuts as the 'quietly discreet' Gustavo Fring at Los Pollos Hermanos.",
        "acts": {
            "Act II": [
                "**Gus Fring debut (Ged & Bradymac):** Everyone describes Gus as calm, soft-spoken, and invisible — then **Gilbert Gottfried** walks up to Walt's booth squinting and shrieking polite customer-service greetings at maximum volume.",
            ],
        },
        "gags": [
            "`gottfried-gus` (Setup) — First Los Pollos Hermanos sit-down.",
        ],
        "gaps": [
            "Riff on how Saul (Jonah Hill / Uncle Jack) pitches \"a guy who knows a guy\" while describing Gilbert Gottfried as super cautious.",
            "Keep the emotional weight of Holly's birth and Combo's street death traceable.",
        ],
        "links": [],
    },
    "bb-s02e12": {
        "premise": "Donald Margolis (John McAfee) meets Walt at the bar before the pivotal night at Jesse and Jane's duplex.",
        "acts": {
            "Act II": [
                "**Donald Margolis (John McAfee, Bradymac):** Turn the bar conversation about \"never giving up on family\" into a surreal John McAfee monologue that Walt somehow treats as profound fatherly wisdom.",
            ],
        },
        "gags": [],
        "gaps": [
            "Decide how dark vs. absurd to play Jane's turning point (especially if Danny DeVito in a wig is Jane — preserve the continuity ripples into `S02E13`, `S03E10`, and `S05E14`!).",
        ],
        "links": [],
    },
    "bb-s02e13": {
        "premise": "Larry David's Mike Ehrmantraut arrives for the morning-after cleanup, while John McAfee's Donald returns to the air-traffic control tower.",
        "acts": {
            "Act I": [
                "**Mike Ehrmantraut debut (Larry David, Bradymac):** Larry David walks into Jesse's duplex to run a dead-serious cartel cleanup while kvetching about the state of the apartment, the coffee, and waking up early.",
            ],
            "Act IV": [
                "Air-traffic control disaster with John McAfee's Donald Margolis — tie back the season's pink-teddy-bear pool teases.",
            ],
        },
        "gags": [
            "`larry-david-mike` (Setup) — First cleanup speech.",
        ],
        "gaps": [
            "Riff on Skyler (Ellen DeGeneres / Martha Stewart) catching Walt's second-phone slip before surgery.",
        ],
        "links": [],
    },
    "bb-s03e01": {
        "premise": "The Cousins arrive — potentially played by TWO identical Nicolas Cages (or two Noel Gugliemis).",
        "acts": {
            "Teaser": [
                "**The Cousins debut:** Two completely silent, shiny-booted Nicolas Cages (or Noel Gugliemis) crawling across the desert shrine with zero explanation.",
            ],
        },
        "gags": [
            "`cage-hector-bell` / Salamanca family — Cousins debut.",
        ],
        "gaps": [
            "Riff on Walt's hilariously tone-deaf high-school gym assembly speech after the plane crash.",
            "Riff on Skyler learning the truth about the meth money.",
        ],
        "links": [
            "[Decision 006 · Salamanca Casting Rule](../../decisions/006-salamanca-casting-rule.md)",
        ],
    },
    "bb-s03e06": {
        "premise": "Old Joe (Danny DeVito) negotiates over the RV at the salvage yard, while Gale (Nathan Fielder / Weird Al) joins Walt in the superlab.",
        "acts": {
            "Act I": [
                "**Gale debut:** Either **Nathan Fielder** (Ged) painfully rehearsing lab small talk, or **\"Weird Al\" Yankovic** (AI) bringing whimsical accordion energy to the underground superlab.",
            ],
            "Act III": [
                "**Old Joe (Danny DeVito, AI):** Quotes Walt a completely fair price for crushing the RV, then bills him separately for the junkyard tour.",
            ],
        },
        "gags": [],
        "gaps": [
            "Preserve Hank's fake-Marie-emergency phone call — it's crucial evidence when Hank confronts Walt in the garage (`S05E09`)!",
        ],
        "links": [],
    },
    "bb-s03e07": {
        "premise": "Hank's parking lot ambush against the Cousins — plus childhood Hector flashback.",
        "acts": {
            "Teaser": [
                "Childhood Hector flashback: lock how our Salamanca family rule ([Decision 006](../../decisions/006-salamanca-casting-rule.md)) plays in flashback.",
            ],
            "Act IV": [
                "Parking lot one-minute warning: test how Verne Troyer / Dr. Phil (with outro music right after the shootout!) / Howie Mandel Hank handles two silent Nicolas Cage Cousins.",
            ],
        },
        "gags": [
            "`dr-phil-hank` — Does the upbeat Dr. Phil theme still play at the end of *One Minute*?",
            "`cage-hector-bell` / Salamanca family — Cousins parking-lot showdown.",
        ],
        "gaps": [
            "Keep Hank's hospital recovery stakes intact so Skyler's gambling cover story still matters in `S03E09`.",
        ],
        "links": [
            "[Decision 003 · Hank Casting Variants](../../decisions/003-hank-casting-variants.md)",
            "[Decision 006 · Salamanca Casting Rule](../../decisions/006-salamanca-casting-rule.md)",
        ],
    },
    "bb-s03e12": {
        "premise": "Larry David delivers the iconic 'No More Half Measures' speech.",
        "acts": {
            "Act II": [
                "**Larry David's Mike (Bradymac):** Gives the grim \"Half Measures\" monologue at Walt's dining table, seamlessly mixing cartel gravitas with Curb-level annoyance at Walt not offering him a coaster.",
            ],
        },
        "gags": [
            "`larry-david-mike` (Showcase) — The \"Half Measures\" monologue.",
        ],
        "gaps": [
            "Riff on Walt's \"Run\" intervention with Peter Dinklage / Terry Crews.",
        ],
        "links": [],
    },
    "bb-s04e01": {
        "premise": "Gilbert Gottfried's silent-until-he-shrieks Box Cutter scene, plus Nathan Fielder's clipboard Victor.",
        "acts": {
            "Act II": [
                "**Victor (Nathan Fielder, AI):** Shadows Walt in the superlab holding a clipboard, awkwardly asking him to repeat the efficiency part for his notes.",
            ],
            "Act III": [
                "**Gilbert Gottfried's Gus (Ged & Bradymac):** Ten agonizing minutes of pure silent menace putting on the hazmat suit, broken by one ear-splitting Gottfried *\"GET BACK TO WORK!\"*",
            ],
        },
        "gags": [
            "`gottfried-gus` (Showcase) — The Box Cutter silence vs. shriek.",
        ],
        "gaps": [
            "Keep Gale's apartment notebook intact so it reaches Hank in `S04E03`–`S04E04`.",
        ],
        "links": [],
    },
    "bb-s04e03": {
        "premise": "Peak comedy convergence: Kuby's fake magic wand debuts at Bogdan's car wash (Eugene Levy's eyebrows), while Dr. Phil Hank handles Marie's open-house shoplifting!",
        "acts": {
            "Act I": [
                "**Marie's open houses:** **Dr. Phil Hank variant (Ged)** confronts Marie's shoplifting arrest like a syndicated intervention; cue Dr. Phil theme.",
            ],
            "Act III": [
                "**Kuby's debut (`kuby-magic-prop`):** Kuby (Rupert Grint / bald Bill Burr / Bill Hader) runs the fake EPA car wash inspection by waving a blatantly fake magic wand over the water bucket — and **Eugene Levy's Bogdan** politely pretends the spell worked while his eyebrows do all the negotiating.",
            ],
        },
        "gags": [
            "`kuby-magic-prop` (Setup) — First fake magic trick on a job; everyone politely goes along.",
            "`bogdan-eyebrows` (Payoff) — The A1A Car Wash buyout negotiation.",
            "`dr-phil-hank` (Callback) — Confronting Marie's shoplifting.",
        ],
        "gaps": [
            "Make sure the car wash sale still closes and Gale's case file still lands in Hank's lap.",
        ],
        "links": [
            "[Decision 003 · Hank Casting Variants](../../decisions/003-hank-casting-variants.md)",
            "[Decision 004 · Kuby's Fake Magic Prop](../../decisions/004-kuby-magic-prop.md)",
        ],
    },
    "bb-s04e04": {
        "premise": "Hank shares Gale's karaoke DVD (Weird Al with his own accordion!) and the W.W. notebook dedication.",
        "acts": {
            "Act II": [
                "**Gale's karaoke video (\"Weird Al\" Yankovic, AI):** On the police evidence TV, Gale brings his own accordion to karaoke and earnestly insists he's just there to watch.",
            ],
        },
        "gags": [],
        "gaps": [
            "Riff on the Whites rehearsing the gambling story script (Ellen DeGeneres / Martha Stewart directing Peter Dinklage!).",
            "Keep the W.W. dedication legible so `S05E08`'s bathroom discovery still lands.",
        ],
        "links": [],
    },
    "bb-s04e10": {
        "premise": "Emotional Walt Jr. caretaking scene (\"Jesse\" name slip) tests the Cavill/Momoa swap during a tender beat.",
        "acts": {
            "Act II": [
                "**Walt Jr. name-slip beat:** Keep Junior's real hurt when beaten-up Walt accidentally calls him \"Jesse\" — even if Cavill helps Walt into bed and Momoa sits in the chair for the line.",
            ],
        },
        "gags": [
            "`walt-jr-swap` (Emotional Callback) — Don't let the swap erase the emotional sting of Walt calling him Jesse.",
        ],
        "gaps": [
            "Riff on Gilbert Gottfried's Gus & Larry David's Mike pulling off the cartel pool heist in Mexico with Paul Rudd's Jesse.",
        ],
        "links": [
            "[Decision 001 · Walt Jr. Dual Casting](../../decisions/001-walt-jr-dual-casting.md)",
        ],
    },
    "bb-s04e11": {
        "premise": "Huell & Kuby visit Ted Beneke (Alan Partridge / Rick Grimes / Tim Robinson) — prime slot for Kuby's fake magic wand escalating into Ted's rug disaster!",
        "acts": {
            "Act II": [
                "**Ted's house (`kuby-magic-prop`):** **Huell** (Professor Klump or Craig Robinson staying firmly seated) and **Kuby** (waving his fake magic wand — or Bill Hader doing all the voices while rehearsing the cover story!) confront **Ted** (Alan Partridge / Rick Grimes / Tim Robinson). Pitch: Kuby waves the wand right as Ted trips on the rug, convincing Kuby his magic is actually real.",
            ],
        },
        "gags": [
            "`kuby-magic-prop` (Escalation) — Fake magic accidentally coincides with Ted's rug mishap.",
        ],
        "gaps": [
            "Riff on Peter Dinklage / Terry Crews's Walt losing his mind laughing in the crawl space.",
        ],
        "links": [
            "[Decision 004 · Kuby's Fake Magic Prop](../../decisions/004-kuby-magic-prop.md)",
        ],
    },
    "bb-s04e13": {
        "premise": "Season 4 climax: Nicolas Cage's Hector bell symphony collides with Gilbert Gottfried's Gus Fring.",
        "acts": {
            "Act IV": [
                "**Casa Tranquila showdown:** **Gilbert Gottfried's Gus** walks up to **Nicolas Cage's Hector**, who delivers an operatic, unmistakable Cage crescendo purely on the wheelchair bell — right before Gus's final shrieking *\"HAW!\"* and tie adjustment.",
            ],
        },
        "gags": [
            "`cage-hector-bell` (Payoff) — The ultimate Nicolas Cage bell performance.",
            "`gottfried-gus` (Payoff) — Gus's grand finale.",
        ],
        "gaps": [
            "Riff on the Lily of the Valley backyard reveal.",
        ],
        "links": [
            "[Decision 006 · Salamanca Casting Rule](../../decisions/006-salamanca-casting-rule.md)",
        ],
    },
    "bb-s05e02": {
        "premise": "Lydia Rodarte-Quayle (Kaitlin Olson or Kristen Wiig) enters the story at the diner.",
        "acts": {
            "Act I": [
                "**Lydia debut:** Either **Kaitlin Olson** (Ged) spiraling in pure Dee Reynolds panic over stevia packets, or **Kristen Wiig** (AI) asking the waiter for a second cup of tea so quietly it sounds like a felony threat.",
            ],
        },
        "gags": [],
        "gaps": [
            "Riff on Larry David's Mike being dragged into business with Lydia.",
        ],
        "links": [],
    },
    "bb-s05e05": {
        "premise": "The train heist — featuring Kuby's fake magic wand stalling the locomotive and Tony Hinchcliffe's Todd.",
        "acts": {
            "Act III": [
                "**Stalling the train (`kuby-magic-prop`):** Kuby stalls his dump truck on the tracks and distracts the train engineers with a terrible magic-wand routine; the train crew politely applauds while Walt, Jesse, and Todd siphon the methylamine.",
            ],
        },
        "gags": [
            "`kuby-magic-prop` (Escalation) — High-stakes train heist powered by polite applause for bad magic.",
        ],
        "gaps": [
            "Handle the Drew Sharp ending carefully so Jesse's break with Walt still motivates `S05E06`.",
        ],
        "links": [
            "[Decision 004 · Kuby's Fake Magic Prop](../../decisions/004-kuby-magic-prop.md)",
        ],
    },
    "bb-s05e09": {
        "premise": "THE PROPOSED SERIES FINALE: Verne Troyer's Hank lowers the garage door on Peter Dinklage's Walt — cut to black! (Plus Howie Mandel glove variant & Paul Rudd's 'Slappa da bass'.)",
        "acts": {
            "Act II": [
                "**Jesse, Badger & Skinny Pete:** Prime slot for **Paul Rudd's Jesse** to casually drop *\"Slappa da bass, mon\"* while hanging with **Post Malone / Brian Redban** and **Pete Davidson**.",
            ],
            "Act IV": [
                "**The Garage Showdown (Leading Pitch — Ged & Bradymac):** **Verne Troyer's Hank** closes the garage door on **Peter Dinklage's Walt** next to a beeping sprinkler timer. See full draft in [`garage-finale.fountain`](../../parody/scripts/garage-finale.fountain). `CUT TO BLACK.` Series over!",
                "**Howie Mandel Alternate (AI):** Hank stops the dramatic standoff cold to carefully snap on latex gloves before punching Walt.",
                "**Dr. Phil Alternate (Ged):** Garage showdown ends abruptly with the Dr. Phil outro theme.",
            ],
        },
        "gags": [
            "`garage-finale` (PAYOFF) — Abrupt series finale cut to black!",
            "`howie-gloves` (Alternate Payoff) — Latex gloves before the punch.",
            "`rudd-slappa-da-bass` (Callback) — *\"Slappa da bass, mon.\"*",
        ],
        "gaps": [
            "Resolve [Decision 002](../../decisions/002-garage-finale.md): does the show truly end here, or do `S05E10`–`S05E16` run as the 'Full Cut' / 'Deleted DVD Episodes'?",
            "Decide what to do with the ruined-White-house cold open if the series cuts to black in Act IV.",
        ],
        "links": [
            "[Decision 002 · The Garage Finale](../../decisions/002-garage-finale.md)",
            "[Decision 003 · Hank Casting Variants](../../decisions/003-hank-casting-variants.md)",
            "[Draft Script · garage-finale.fountain](../../parody/scripts/garage-finale.fountain)",
            "[Side-by-Side Review · garage-finale.json](../../parody/reviews/garage-finale.json)",
        ],
    },
    "bb-s05e10": {
        "premise": "Huell and Kuby guard the mountain of cash — peak Professor Klump / Craig Robinson + fake magic wand energy! (Status depends on Garage Finale decision.)",
        "acts": {
            "Act II": [
                "**Storage unit money pile:** **Huell** (Eddie Murphy as Professor Klump or Craig Robinson staying seated on the cash) and **Kuby** (trying to make a pallet of cash \"disappear\" with his wand; Huell politely nods).",
            ],
        },
        "gags": [
            "`kuby-magic-prop` (Payoff?) — Kuby tries to vanish $80 million with a plastic wand.",
        ],
        "gaps": [
            "If [Decision 002](../../decisions/002-garage-finale.md) locks `S05E09` as the finale, decide whether to move this Huell/Kuby money-pile bit earlier or keep it as a bonus scene.",
        ],
        "links": [
            "[Decision 002 · The Garage Finale](../../decisions/002-garage-finale.md)",
            "[Decision 004 · Kuby's Fake Magic Prop](../../decisions/004-kuby-magic-prop.md)",
        ],
    },
    "bb-s05e13": {
        "premise": "Desert trap & shootout — Steven Seagal's Gomez and Gary Busey's Jack Welker collide in To'hajiilee.",
        "acts": {
            "Act III": [
                "**Steven Seagal's Gomez:** Delivers the arrest of Heisenberg in an unintelligible mumble (possibly without getting out of the SUV); Hank still yells *\"WHAT?!\"*",
                "**Jack Welker's crew arrives:** **Gary Busey** rolls into the desert bringing pure unscripted chaos.",
            ],
        },
        "gags": [
            "`seagal-gomez` (Climax) — Final desert mumble.",
        ],
        "gaps": [
            "Check continuity against [Decision 002](../../decisions/002-garage-finale.md) (Full Cut vs. Garage Finale Cut).",
        ],
        "links": [
            "[Decision 002 · The Garage Finale](../../decisions/002-garage-finale.md)",
        ],
    },
    "bb-s05e15": {
        "premise": "Ed Galbraith the Disappearer (Norm Macdonald or Harrison Ford) hides Walt in New Hampshire — plus Junior's final phone call.",
        "acts": {
            "Act I": [
                "**Ed Galbraith (Norm Macdonald, Ged):** Turns the life-or-death vacuum-shop extraction into an unhurried, meandering Norm Macdonald shaggy-dog story about an old acquaintance in Moose Jaw.",
                "**Ed Galbraith Alternate (Harrison Ford, AI):** Visibly far more annoyed about a missing vacuum attachment than about harboring America's most-wanted fugitive.",
            ],
            "Act III": [
                "**Walt Jr. phone call (`walt-jr-swap`):** Cavill picks up the school office phone; mid-sentence cut to Momoa hanging up.",
            ],
        },
        "gags": [
            "`walt-jr-swap` (Late Escalation) — Swap during Walt's desperate New Hampshire phone call.",
        ],
        "gaps": [
            "Check whether Norm Macdonald's Ed scene moves earlier or stays in the Full Cut if `S05E09` becomes the finale.",
        ],
        "links": [
            "[Decision 001 · Walt Jr. Dual Casting](../../decisions/001-walt-jr-dual-casting.md)",
            "[Decision 002 · The Garage Finale](../../decisions/002-garage-finale.md)",
        ],
    },
}


def clean_title(raw: str) -> str:
    return re.sub(r"\s*\(episode\)\s*$", "", raw, flags=re.IGNORECASE).strip()


def slugify(title: str) -> str:
    text = clean_title(title)
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    text = text.replace("'", "").replace("’", "").replace(".", "")
    return re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()


def parse_casting_board() -> list[dict[str, str]]:
    """Read character rows in order from lore/casting-board.md."""
    rows = []
    if not CASTING_BOARD_PATH.is_file():
        return rows
    in_table = False
    for line in CASTING_BOARD_PATH.read_text(encoding="utf-8").splitlines():
        if line.startswith("| Character |"):
            in_table = True
            continue
        if in_table and line.startswith("| ---"):
            continue
        if in_table and line.startswith("| "):
            cols = [c.strip() for c in line.strip("|").split("|")]
            if len(cols) >= 4:
                rows.append({
                    "character": cols[0],
                    "status": cols[1],
                    "picks": cols[2],
                    "notes": cols[3],
                })
        elif in_table and not line.strip():
            in_table = False
    return rows


def extract_wiki_episode_meta(continuity: dict) -> dict[str, dict]:
    """Read factual airdate and on-screen credited cast from local SQLite snapshot if available."""
    meta: dict[str, dict] = {}
    if not DATABASE.is_file():
        return meta
    with closing(sqlite3.connect(f"{DATABASE.as_uri()}?mode=ro", uri=True)) as db:
        for ep_id, info in continuity.items():
            row = db.execute(
                "SELECT wikitext FROM pages WHERE page_id = ?", (info["page_id"],)
            ).fetchone()
            if not row or not row[0]:
                continue
            text = COMMENT.sub("", row[0])
            air_match = AIRDATE.search(text)
            airdate = ""
            if air_match:
                airdate = re.sub(r"<ref\b[^>]*>.*?</ref>|<[^>]+>", "", air_match.group(1)).strip()
                airdate = re.sub(r"\[\[([^\]|]+)\|([^\]]+)\]\]", r"\2", airdate)
                airdate = re.sub(r"\[\[([^\]]+)\]\]", r"\1", airdate)

            # Parse Credits section carefully (including shared Cousins lines and credit-only flags)
            cast_by_role: dict[str, tuple[str, bool]] = {}
            headings = list(HEADING.finditer(text))
            for idx, heading in enumerate(headings):
                if heading[2].strip().casefold() != "credits":
                    continue
                end = next(
                    (m.start() for m in headings[idx + 1:] if len(m[1]) <= len(heading[1])),
                    len(text),
                )
                section = text[heading.end():end]
                for actor, role, label, tail in SINGLE_CREDIT.findall(section):
                    actor_name = re.sub(r"\s*\(actor\)\s*$", "", actor, flags=re.IGNORECASE).strip()
                    role_name = label if (role == "J. P. Wynne High School" and label == "Teacher") else role.strip()
                    credit_only = "credit only" in tail.lower()
                    if role_name == "The Cousins":
                        cast_by_role.setdefault("Leonel Salamanca", (actor_name, credit_only))
                        cast_by_role.setdefault("Marco Salamanca", (actor_name, credit_only))
                    else:
                        cast_by_role.setdefault(role_name, (actor_name, credit_only))
                for actor1, actor2, tail in COUSINS_CREDIT.findall(section):
                    credit_only = "credit only" in tail.lower()
                    cast_by_role.setdefault("Marco Salamanca", (actor1.strip(), credit_only))
                    cast_by_role.setdefault("Leonel Salamanca", (actor2.strip(), credit_only))
                break

            meta[ep_id] = {"airdate": airdate, "cast": cast_by_role}
    return meta


def episode_relpath(ep_id: str, title: str) -> Path:
    code = ep_id[3:]  # e.g. s01e01
    season_dir = code[:3]  # s01
    return Path(season_dir) / f"{code}-{slugify(title)}.md"


def make_link(from_path: Path, to_path: Path, label: str) -> str:
    rel = Path(os.path.relpath(to_path, from_path.parent)).as_posix()
    return f"[{label}]({rel})"


def render_episode(
    ep_id: str,
    info: dict,
    paths: dict[str, Path],
    previous: list[str],
    continuity: dict,
    cast_board: list[dict[str, str]],
    wiki_meta: dict,
) -> str:
    code = ep_id[3:].upper()  # S01E01
    season_num = int(code[1:3])
    ep_num = int(code[4:6])
    title = clean_title(info["title"])
    seed = SEEDED_RIFFS.get(ep_id)
    status = "template"
    airdate = wiki_meta.get("airdate", "")

    my_path = EPISODES_DIR / paths[ep_id]
    prev_links = (
        " · ".join(
            make_link(my_path, EPISODES_DIR / paths[p], f"{p[3:].upper()} · {clean_title(continuity[p]['title'])}")
            for p in previous
        )
        if previous
        else "*(None linked — early setup or standalone beat)*"
    )
    next_links = (
        " · ".join(
            make_link(my_path, EPISODES_DIR / paths[n], f"{n[3:].upper()} · {clean_title(continuity[n]['title'])}")
            for n in info["follow_up"]
        )
        if info["follow_up"]
        else "*(Series finale — check El Camino / Better Call Saul tie-ins)*"
    )

    # Match episode cast against the AU casting board
    ep_cast = wiki_meta.get("cast", {})
    cast_rows = []
    for entry in cast_board:
        char = entry["character"]
        if char in ep_cast:
            orig_actor, credit_only = ep_cast[char]
            if credit_only:
                continue
            cast_rows.append(f"| {char} | {orig_actor} | {entry['picks']} |")

    cast_section = ""
    if cast_rows:
        cast_section = (
            "\n### Recast Characters Appearing Here\n\n"
            "| Character | Original Actor | Current AU Recast Options |\n"
            "| --- | --- | --- |\n"
            + "\n".join(cast_rows)
            + "\n"
        )

    premise = (
        seed["premise"]
        if seed and seed.get("premise")
        else "*(What's the big comedic engine or recast collision for this episode? Drop a 1-sentence pitch!)*"
    )

    act_blocks = []
    seeded_acts = seed.get("acts", {}) if seed else {}
    for act in ("Teaser", "Act I", "Act II", "Act III", "Act IV"):
        items = seeded_acts.get(act)
        if items:
            bullets = "\n".join(f"- {item}" for item in items)
        else:
            bullets = f"- *(Slot rough parody beats or gags for {act} here...)*"
        act_blocks.append(f"### {act}\n\n{bullets}")

    gags_block = (
        "\n".join(f"- {g}" for g in seed["gags"])
        if seed and seed.get("gags")
        else "- *(No running gags slotted yet — check [`lore/running-gags.md`](../../lore/running-gags.md) for callbacks to plant here!)*"
    )

    default_gaps = [
        "Pick the main comedic premise / big swing for this episode.",
        "Slot at least one recast character interaction or running-gag callback.",
        "Check parody guardrails above so downstream continuity links stay intact (or log any intentional breaks).",
    ]
    gaps_list = seed["gaps"] if (seed and seed.get("gaps")) else default_gaps
    gaps_block = "\n".join(f"- [ ] {g}" for g in gaps_list)

    links_block = (
        "\n".join(f"- {lnk}" for lnk in seed["links"])
        if seed and seed.get("links")
        else "- *(No linked decisions or Fountain scripts yet — add links here as scenes take shape!)*"
    )

    frontmatter_title = title.replace('"', '\\"')
    lines = [
        "---",
        f"id: {ep_id}",
        f"code: {code}",
        f"season: {season_num}",
        f"episode: {ep_num}",
        f'title: "{frontmatter_title}"',
        f'airdate: "{airdate}"',
        f"status: {status}",
        *(["ideas: preliminary"] if seed else []),
        f"wiki_revision: {info['revision_id']}",
        "---",
        "",
        f"# {code} · {title}",
        "",
        f"> **Stage:** `{status}`{' · Preliminary ideas' if seed else ''} *(template → riffing → outlined → drafting → locked)*",
        "> **How to edit:** Drop rough ideas straight into any Act or the Scratchpad below. Nothing is final until we lock it in [`decisions/`](../../decisions/README.md)!",
        "",
        "## Original Breaking Bad Backbone",
        "",
        f"- **Original airdate:** {airdate or 'TBD'}",
        f"- **Screen order:** {info['screen_order']}",
        f"- **Who knows what:** {info['knowledge']}",
        f"- **Parody guardrails:** {info['continuity']}",
        f"- **Earlier setups:** {prev_links}",
        f"- **Follow-through:** {next_links}",
        f"- **Wiki evidence:** [Breaking Bad Wiki revision {info['revision_id']}](https://breakingbad.fandom.com/wiki/Special:PermanentLink/{info['revision_id']})",
        cast_section.rstrip(),
        "",
        "## Parody Premise & Big Swing",
        "",
        premise,
        "",
        "## Act-by-Act Rough Plan",
        "",
        "\n\n".join(act_blocks),
        "",
        "## Active Running Gags & Callbacks",
        "",
        gags_block,
        "",
        "## Gaps to Fill & Open Questions",
        "",
        gaps_block,
        "",
        "## Writers' Scratchpad (Drop Unfiltered Riffs Here)",
        "",
        "- *(Add `- **@yourname (YYYY-MM-DD):** rough joke or pitch...` — no formatting rules!)*",
        "",
        "## Linked Decisions & Scripts",
        "",
        links_block,
        "",
    ]
    return "\n".join(lines)


def write_episode_template() -> None:
    content = """---
id: bb-s00e00
code: S00E00
season: 0
episode: 0
title: "Episode Title"
airdate: ""
status: template
wiki_revision: 0
---

# S00E00 · Episode Title

> **Stage:** `template` *(template → riffing → outlined → drafting → locked)*

## Original Breaking Bad Backbone

- **Screen order:** *(What happens in viewing order)*
- **Who knows what:** *(Key character knowledge state)*
- **Parody guardrails:** *(Continuity pieces to keep or consciously relocate)*

## Parody Premise & Big Swing

*(One-sentence comedic engine for this episode.)*

## Act-by-Act Rough Plan

### Teaser
- 

### Act I
- 

### Act II
- 

### Act III
- 

### Act IV
- 

## Active Running Gags & Callbacks

- 

## Gaps to Fill & Open Questions

- [ ] 

## Writers' Scratchpad (Drop Unfiltered Riffs Here)

- 

## Linked Decisions & Scripts

- 
"""
    (EPISODES_DIR / "_template.md").write_text(content, encoding="utf-8")


def read_status_from_file(path: Path) -> str:
    for line in path.read_text(encoding="utf-8").splitlines()[:20]:
        if line.startswith("status:"):
            return line.split(":", 1)[1].strip().strip('"').strip("'")
    return "template"


def write_episodes_index(continuity: dict, paths: dict[str, Path]) -> None:
    by_season: dict[int, list[tuple[str, str, Path, str]]] = {}
    counts: dict[str, int] = {"template": 0, "riffing": 0, "outlined": 0, "drafting": 0, "locked": 0}
    for ep_id, info in continuity.items():
        code = ep_id[3:].upper()
        season = int(code[1:3])
        rel = paths[ep_id]
        status = read_status_from_file(EPISODES_DIR / rel)
        counts[status] = counts.get(status, 0) + 1
        by_season.setdefault(season, []).append((code, clean_title(info["title"]), rel, status))

    lines = [
        "# Breaking Bad 62-Episode Template Board",
        "",
        "Every episode of *Breaking Bad* (`S01E01`–`S05E16`) has its own plain-Markdown writers' room sheet. Pick any episode below, click **✏️ Edit** on GitHub, and start slotting in parody beats, running gags, or rough scratchpad ideas!",
        "",
        f"**Room progress:** {sum(counts.get(k, 0) for k in STARTED)}/62 started · `{counts.get('riffing', 0)}` riffing · `{counts.get('outlined', 0)}` outlined · `{counts.get('drafting', 0)}` drafting · `{counts.get('locked', 0)}` locked · `{counts.get('template', 0)}` unstarted sheets *(62 total)*",
        "",
        "**Stage legend:** `template` (unstarted, may include preliminary ideas) → `riffing` (brainstorming) → `outlined` (writing starts here) → `drafting` (Fountain script underway) → `locked` (final draft)",
        "",
    ]

    for season in sorted(by_season):
        eps = by_season[season]
        active = sum(1 for *_, st in eps if st in STARTED)
        lines.extend([
            f"## Season {season} ({active}/{len(eps)} started)",
            "",
            "| Code | Episode | Stage | Parody Guardrail Preview |",
            "| --- | --- | --- | --- |",
        ])
        for code, title, rel, status in eps:
            ep_id = "bb-" + code.lower()
            guard = continuity[ep_id]["continuity"]
            short_guard = (guard[:95] + "…") if len(guard) > 95 else guard
            lines.append(f"| `{code}` | [{title}]({rel.as_posix()}) | `{status}` | {short_guard} |")
        lines.append("")

    (EPISODES_DIR / "README.md").write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="Overwrite existing episode files")
    parser.add_argument("--index-only", action="store_true", help="Refresh the board without touching sheets")
    args = parser.parse_args()

    continuity = json.loads(CONTINUITY_PATH.read_text(encoding="utf-8"))

    paths = {ep_id: episode_relpath(ep_id, info["title"]) for ep_id, info in continuity.items()}
    if args.index_only:
        write_episodes_index(continuity, paths)
        return
    cast_board = parse_casting_board()
    wiki_meta = extract_wiki_episode_meta(continuity)
    previous: dict[str, list[str]] = {ep_id: [] for ep_id in continuity}
    for ep_id, info in continuity.items():
        for later in info["follow_up"]:
            previous[later].append(ep_id)

    EPISODES_DIR.mkdir(exist_ok=True)
    created = 0
    skipped = 0
    for ep_id, info in continuity.items():
        dest = EPISODES_DIR / paths[ep_id]
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists() and not args.force:
            skipped += 1
            continue
        content = render_episode(
            ep_id, info, paths, previous[ep_id], continuity, cast_board, wiki_meta.get(ep_id, {})
        )
        dest.write_text(content, encoding="utf-8")
        created += 1

    write_episode_template()
    write_episodes_index(continuity, paths)
    print(f"Episode templates ready: {created} created, {skipped} kept unchanged ({len(continuity)} total).")


if __name__ == "__main__":
    main()
