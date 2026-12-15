# Listen to your Letter: An Interactive Sound Installation That Translates Letters to Music

![Image: Listen to your Letter installation at the MIT Chapel.](docs/images/listen_to_your_letter_gui.png)

## Project Description

Listen to your Letter is an interactive algorithmic composition system that translates letters into music. It was installed and exhibited at the MIT Chapel during the Massachusetts Institute of Technology's Office of Religious, Spiritual, and Ethical Life (ORSEL) event [*What Is Your Light?*](https://calendar.mit.edu/event/what-is-your-light-2026), offering visitors a personal musical experience to take home toward the end of the exhibition. Participants are invited to write a letter to themselves about what came to mind during the event. When they press Listen, the letter begins playing as one cohesive piece of music with instrumental layers and a clear musical structure. Multiple pairs of headphones receive the same audio output, enabling a communal listening experience. This allows visitors to listen to each other’s letters without reading each other’s words.

The core challenge of the project was balancing the data fidelity of the text-to-music translation with musical coherence. Most text-to-music systems merely map each letter to a distinct note on a scale, but this results in a non-musical melody due to frequent wide intervals. Listen to your Letter tackles this problem by letting each character determine the stepwise motion of the melody from the previous note on a two-octave major pentatonic scale, based on its position in the alphabet. This results in a melody algorithm that always produces the same melodic contour for the same input while maintaining musicality. The system also supports musical aesthetics through developing a musical arc throughout the piece. The participant’s letter is analyzed and divided into groups of words, then the groups are divided into three musical sections: beginning, middle, and end. The middle section is transposed to a contrasting key before returning to the home key in the end section, creating an A-B-A form. The output data of the composition engine is mapped to four synthesis layers: lead, chord, bass, and drums. Each layer fades in at a different time to create sonic progression. These macrostructural algorithms give the composition a cohesive muscial narrative. 

## Implementation

![Image: Max Patch of Listen to you Letter](docs/images/listen_to_your_letter_maxpatch.png)

### System architecture

The software is programmed in Max, with additional scripting in JavaScript. The patch consists of three parts: the user input, the algorithmic composition engine, and the synthesis engine. The signal flows in this order:

1. **User input.** The `textedit` object uses `@outputmode 1` to prevent bypassing commas, so the whole letter is sent as a single `text <symbol>` message. The letter only reaches the algorithmic composition system when the *Listen* button is pressed, which opens a `gate`, bangs the `textedit`, and closes the `gate` again.
2. **Algorithmic composition engine.** A JavaScript (V8) script, `listenToYourLetter_v1.js`, is loaded with `[v8 listenToYourLetter_v1.js]`. It turns the whole letter into looping, layered music before playback starts and fills three `coll` objects (`melody`, `chord`, `bass`). The total number of steps is counted to calculate total length of the letter to develop the musical structure algorithm.
3. **Synthesis engine.** A `metro 8n` at a `transport` tempo drives a `counter`. Each step is sent to all three `coll`s, and any note stored at that step is passed through `makenote` and `prepend midievent` to its own instance of the Vital synthesizer. The drum layer is a looped cymbal sample played by `groove~`. The four layers go through the Valhalla VintageVerb effect with increasing mix value over time, then to the audio output device via `ezdac~`.

### Algorithmic composition engine

The algorithmic composition engine has the following structure.

**1. Recognize words by space in between.** The letter is cut to the character limit of 300 characters (`MAX_CHARS`) and split at any run of whitespace. An empty letter does nothing.

**2. Make groups of words a musical pattern that will loop.** The number of words per group depends on the total length of the letter, determined by comparing it to `FEW_WORDS`:

| Words in letter | Words per group | Chord layer |
| --- | --- | --- |
| 3 or fewer (`FEW_WORDS`) | 1 | Off, so only melody plays (with bass when there are 2+ sections) |
| 4 or more | 2 (if the word count is odd, the last group has 1 word) | On |

**3. Make sections of groups that will be the greater musical structure.** Whenever there are 3 or more groups, there are always 3 sections: Beginning, Middle and End. The Middle has a key change, while the Beginning and End stay in the home key. Each section gets 1/3 of the groups, and when the count doesn't divide by 3, the earlier sections get the extra group (for example, 10 groups split 4 / 3 / 3). Fewer than 3 groups means fewer sections: 1 group is a single section, and 2 groups are a Beginning and an End, both in the home key. The key change only transposes up, by 1, 2 or 3 semitones (`KEY_OFFSET`), since transposing down killed the sense of progression when tested. The global key is chosen randomly for each letter among C, B♭, B, D♭ and D (`GLOBAL_KEY`).

**4. Turn each letter into a melody note.** Letters are mapped to 0-25 by `snapToZero()`, case-insensitive. Each letter moves the melody −1 to +1 pentatonic steps from the previous note:

| `alphabetNum % 3` | Pentatonic steps | Letters |
| --- | --- | --- |
| 0 | −1 | a d g j m p s v y |
| 1 | 0 | b e h k n q t w z |
| 2 | +1 | c f i l o r u x |

```js
position += (alphabetNum % 3) - 1;
```

The melody continues from group to group, starting in the middle of the range. Notes stay within two octaves of major pentatonic (`RANGE`), bouncing back at the top and bottom. Non-letters (space, punctuation, special characters, etc.) become a rest. `penta()` converts the scale position to semitones above `ROOT`:

```js
12 * Math.floor(position / 5) + PENTA[position % 5]   // PENTA = [0, 2, 4, 7, 9]
```

For example, "Dear self," becomes the following melody in the key of C:

| Character | D | e | a | r | ␣ | s | e | l | f | , |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Pentatonic steps | −1 | 0 | −1 | +1 | rest | −1 | 0 | +1 | +1 | rest |
| Note | A4 | A4 | G4 | A4 | – | G4 | G4 | A4 | C5 | – |

**5. Make each pattern loop in a set rhythm.** One letter is one step, which is one 8th note. Each pattern is padded with rests to whole phrases of 2 bars (16 steps, `PHRASE`) and plays `LOOPS` (2) times before the next group starts, establishing a pattern.

**6. Layer chords and bass under the melody.** Each group gets one chord, held for both loops of the pattern. The first group of each section is always `CHORDS[0]`, and the other groups get one of `CHORDS[1]`-`CHORDS[3]`, chosen by `sumCodes() % 3`. `sumCodes()` adds all character codes of the words in the group, so the same words always give the same chord. Chords are voiced from `PAD_ROOT` (C3). The bass plays the root of each group's chord from `BASS_ROOT` (C2), only when there are 2+ sections. In the Middle section, melody, chords and bass are all transposed by the key change.

| Chord | Notes (in C) | Bass |
| --- | --- | --- |
| Imaj13 (`CHORDS[0]`) | C E A B | C |
| iiim11 (`CHORDS[1]`) | D E G A | E |
| IVmaj7 (`CHORDS[2]`) | C E F A | F |
| ii7sus4 (`CHORDS[3]`) | D G A C | D |

**7. End the piece.** Melody, chord and bass resolve to the home tonic and ring for 2 bars.

**8. Output to Max.** All three `coll`s are cleared first, then the whole score is written at once. Melody, chords and bass go to separate `coll`s as `<step> <note(s)>`. The total number of steps is sent last, to stop playback.

| Inlet / Outlet | Connected to | Entries |
| --- | --- | --- |
| Inlet 0 | `textedit @outputmode 1` | `text <symbol>` |
| Outlet 0 | `coll melody` | `<step> <midi note>` |
| Outlet 1 | `coll chord` | `<step> <n1> <n2> <n3> <n4>` (only when > `FEW_WORDS`) |
| Outlet 2 | `coll bass` | `<step> <midi note>` (only when there are 2+ sections) |
| Outlet 3 | Total number of steps | Used to stop playback and fade layers over time |

### Synthesis engine

The synthesis engine compares the current step to the total step count to fade layers over time, so that both short and long letters build up gradually. All voices are custom-programmed within Vital, and the drum sample was downloaded from Splice.

| Step | Event |
| --- | --- |
| Start | Melody layer plays; chord, bass and drums layers reset to −70 dB |
| 10% of total steps | Chord layer fades in to 0 dB over 5 s |
| 30% of total steps | Bass layer fades in to 0 dB over 5 s |
| 50% of total steps | Drums layer fades in to −13 dB over 8 s, only when the total is more than 200 steps |
| 64 steps before the end | Drums layer fades out to −50 dB over 30 s |
| Throughout | Reverb mix increases from 0 to 0.55 |
| Total step count reached | `metro` stops; recording stops 15 s later |

## Result

Listen to your Letter reliably turns users' letter into music with a clear musical structure and musicality. Letting each character determine the stepwise motion of the melody from the previous note on a two-octave major pentatonic scale avoids the frequent wide intervals of mapping each letter to a distinct note, while keeping the translation faithful to the letter. Treating whitespace and non-letters as rests gives each pattern a rhythm that comes from the words themselves. Looping each pattern, fading layers in over time, and the key change in the Middle section give each letter a sense of progression from Beginning to End.

## Limitations

- The melody algorithm always produces the same series of notes *relative to the key*, but not the same absolute pitches. Since the global key and the key change are chosen randomly at a new run, the same letter plays in a different key each time. This was intentionally implemented with the experience of communal listening in mind, as a clearer difference between each other's outputs would keep them more engaged.
- With only three possible pentatonic steps, many different letters and words produce similar melody.
- Since `sumCodes()` only adds character codes, words with the same letters in a different order always get the same chord.
- The patch depends on third-party plug-ins: Vital, Valhalla VintageVerb
