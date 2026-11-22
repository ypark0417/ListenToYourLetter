/* 
    This is a JavaScript (V8) script for Max
        - Load with [v8 listenToYourLetter.js] on Max
        - Turns the whole letter into a looping, layered music and fills three colls.

    Sturcure
        1. Recognize words by space in between
            - Splits the letter at any run of whitespace
            - Empty letter: nothing happens

        2. Make groups of words a musical pattern that will loop
            - Words per group depends on the total length of the letter
                - Determined by comparing to `FEW_WORDS`
                - 8 words or fewer: 1 word per group, chord layer is off completely so only melody plays
                - 9 words or more: 2 words per group, chord layer is on
                    - If the word count is odd, the last group has 1 word
            - Each group gets one chord, the first group is always locked to `CHORDS[0]`

        3. Make phases of groups that will be the greater musical structure
            - Always 3 Phases whenever 3 or more groups: Beginning - Middle - End
                - Middle has a key change, Beginning and End stays diatonic
                - Fewer than 3 groups means fewer phases
                    - 1 group is a single phase; 2 groups are a beginning and an end, both in the home key
            - Each phase gets 1/3 of the groups
                - When the count doesn't divide by 3, the earlier phases get the extra group
                    - (ex) 10 groups split 4 / 3 / 3
            - Each phase still starts on `CHORDS[0]` with a new root

        4. Turn each letter into a melody note
            - Letters are mapped to 0-25 by `snapToZero()`, case-insensitive
                - Non-letters (space, punctuation, digits, etc.) become a rest
            - Each letter moves the melody -2 to +2 pentatonic steps from the previous note
                - Movement = (letter index % 5) - 2
                - The melody continues from group to group, starting in the middle of the range
            - Notes stay within two octaves of major pentatonic (`RANGE`), bouncing back at the top and bottom
            - `penta()` converts the scale position to semitones above `ROOT`

        5. Make each pattern loop in a set rhythm
            - One letter = one step = one 8th note
            - Each pattern is padded with rests to whole bars of 8 steps (`BAR`)
            - Each pattern plays `LOOPS` (2) times before the next group starts

        6. Layer chords and bass under the melody
            - Chord: one chord per group, held for both loops of the pattern
                - First group of each phase: `CHORDS[0]`
                - Other groups: one of `CHORDS[1]`-`CHORDS[3]`, chosen by `sumCodes() % 3`
                    - Same words always give the same chord
                - Voiced from `PAD_ROOT`
            - Bass: one note at the start of each phase, only when there are 2+ phases
                - Plays the tonic of that phase's key from `BASS_ROOT`
            - In the Middle phase, melody, chords and bass are all transposed by `KEY_OFFSET[0]`

        7. End the piece
            - Melody, chord and bass resolve to the home tonic
            - Rings for 2 bars

        8. Output to Max
            - Clears all three colls first, then writes the whole score at once
            - Melody, chords and bass go to separate colls as <step> <note(s)>
            - Total number of steps is sent last, to stop playback

    Inlet and Outlets in Max
        inlet 0  : connect [textedit @outputmode 1] directly (it sends "text <symbol>")
        outlet 0 : [coll mel]   entries: <step> <midi note>
        outlet 1 : [coll chord]  entries: <step> <n1> <n2> <n3> (only when > FEW_WORDS)
        outlet 2 : [coll bass]  entries: <step> <midi note>     (only when there are 2+ phases)
        outlet 3 : total number of steps (use it to stop playback)
        outlet 4 : [coll arp]   entries: <step> <note> <delay ms> <note> <delay ms> ... (only in Middle phase of word mode)

    Word mode (long letters)
        - If one step per character would be longer than `MAX_STEPS`, each word becomes one step instead
        - 8 words per group, so each pattern is one bar
        - Each word moves the melody -2 to +2 pentatonic steps, (sum of letter indices % 5) - 2
        - Beginning and End: one melody note per word
        - Middle: each word's letters are played as an arpeggio spread evenly within its step

    step = division defined in `metro`
*/

autowatch = 1;  // Max reloads the .js file immediately
inlets = 1;     // Total number of inlets coming into this script
outlets = 5;    // Total number of outlects coming out from this script

const STEP_MS = 260;    // `metro` interval in ms; must match the patch
const MAX_STEPS = Math.floor(60000 / STEP_MS);  // length in steps (about 1 min) above which a letter switches to word mode

const ROOT = 60;        // melody key centre (C4)
const PAD_ROOT = 48;    // chord voicing centre (C3)
const BASS_ROOT = 36;   // bass / drone (C2)
const PENTA = [0, 2, 4, 7, 9];  // major pentatonic
const RANGE = 10;       // pentatonic positions 0..10 = two octaves
const BAR = 8;          // patterns are padded to whole bars of 8 steps
const LOOPS = 2;        // how many times each pattern repeats
const PHASE = 4;        // groups per phase
const FEW_WORDS = 8;    // at or below this, each word is its own pattern

// Chords: Imaj13, iiim11, IVmaj7, ii7sus4
// CHORDS[0] is always the first chord within a phase, the rest is chosen by algorithm among the remaining three
const CHORDS = [[0, 4, 9, 11], [2, 4, 7, 9], [0, 4, 5, 9], [2, 7, 9, 12]];

// Key offsets for the "middle" phases (first and last phase stay home)
// Not used yet (always +1 for now), but later to be randomized from these options so that users have different results from each other
const KEY_OFFSET = [1, -1, 2];

// Max automatically passes input argument that is a `text` selector to function named `text`
    // Pack input text arguments into one list
function text(...text) {
    // Join list elements into one single string then build
    main(text.join(" "));
}

// Map both upper and lower case alphabets to 0-25
function snapToZero(charCode) {
    // A-Z
    if (charCode >= 65 && charCode <= 90) return charCode - 65;
    // a-z
    if (charCode >= 97 && charCode <= 122) return charCode - 97;
    // if not alphabet
    else return -1;
}

// Compute relative note number on two octave pentatonic scale
// `position` spans 0-10 indicating two octaves of pentatnic
function penta(position) {
        // Multiply by 12 to represent octave value in semitone
    return 12 * 
        // Caculate which octave (0, 1, 2) the note is in 
        Math.floor(position / 5)
        // Offset to exact scale degree 
        + PENTA[position % 5];
}

// Take array of strings and add all character codes for selection of chords
// Design decision justification:
// - Same words always give the same chord, so the piece is a faithful translation of the letter
// - Every letter affects the result, so different groups usually get different chords
function sumCodes(words) {
    let codeSum = 0;
    // for each word
    for (const word of words) {
        // Add all character codes and store in `sum`
        for (let charIndex = 0; charIndex < word.length; charIndex++) {
            codeSum += word.charCodeAt(charIndex);
        }
    }
    return codeSum;
}

// Keep `position` within 0-`RANGE` by bouncing off the top and bottom
function bounce(position) {
    if (position > RANGE) return 2 * RANGE - position;
    else if (position < 0) return -position;
    return position;
}

// Compute total length in steps when every character is one step, without outputting anything
function charModeSteps(words) {
    const groupSize = words.length <= FEW_WORDS ? 1 : 2;
    // Ending rings for two bars
    let steps = BAR * 2;
    for (let start = 0; start < words.length; start += groupSize) {
        // Characters plus one rest between words, padded to whole bars, repeated `LOOPS` times
        const melodyLength = words.slice(start, start + groupSize).join(" ").length;
        steps += Math.ceil(melodyLength / BAR) * BAR * LOOPS;
    }
    return steps;
}

function main(letter) {
    // split letter into array of words by whitespace and remove elelments that are empty, then return the array
    const words = letter.split(/\s+/).filter(word => word.length > 0);
    // if letter is empty, return
    if (words.length === 0) return;

    // Long letters switch to one step per word to stay within `MAX_STEPS`
    const useWordMode = charModeSteps(words) > MAX_STEPS;
 
    // Words -> Groups
    // set how many words per group depending on letter length (word mode: one bar of words)
    const groupSize = useWordMode ? BAR : (words.length <= FEW_WORDS ? 1 : 2);
    const groups = [];
    // iterate through `words` and group elements
    for (let start = 0; start < words.length; start += groupSize) {
        // append an element containing either 1 or 2 words to `groups`
        groups.push(words.slice(start, start + groupSize));
    }

    // Groups -> Phases
    // set phase count depending on the group length, max is 3
    const phaseCount = groups.length < 3 ? groups.length : 3;
    const useChords = groupSize > 1;
    const useBass = phaseCount > 1;
    
    // Send "clear" message to `coll` that will be connected to outlets 0-2 and 4
    outlet(0, "clear");
    outlet(1, "clear");
    outlet(2, "clear");
    outlet(4, "clear");
 
    // Current position in time
    // length of each step is set by `metro` in max
    let step = 0;
    // Current melody position within scale
    // start in the middle of the range to allow both +/- position offset
    let position = 5; 
    // For phase change edge detection
    let previousPhase = -1;
 
    // For every group in `groups`
    for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
        // Compute which phase (0, 1, 2) this group is in (Each phase = 1/3 of total letter)
        const phase = Math.floor(phaseCount * groupIndex / groups.length);

        // Determine if this group needs transpostion
        const isAOrC = phase === 0 || phase === phaseCount - 1;
        const transpose = isAOrC ? 0 : KEY_OFFSET[0];

        // Check if the group transitioned into a different phase
        const isPhaseStart = phase !== previousPhase;
        previousPhase = phase;
 
        // ---------------------------------------------------------------------------
        // Melody Generation: Each character moves -2 to +2 on pentatonic scale from the last note

        const melody = [];
        // Word mode only: notes of each word's arpeggio, same index as `melody`
        const arpeggios = [];
        const group = groups[groupIndex];

        // Word mode: each word is one step
        if (useWordMode) for (const word of group) {
            // Alphabet indices of the letters in `word`
            const letters = [];
            for (let charIndex = 0; charIndex < word.length; charIndex++) {
                const alphabetNum = snapToZero(word.charCodeAt(charIndex));
                if (alphabetNum >= 0) letters.push(alphabetNum);
            }

            // Word without any alphabet is a rest
            if (letters.length === 0) { melody.push(null); arpeggios.push(null); continue; }

            // Compute note position from the sum of letter indices
            const letterSum = letters.reduce((sum, alphabetNum) => sum + alphabetNum, 0);
            position = bounce(position + (letterSum % 5) - 2);
            melody.push(ROOT + penta(position));

            // Arpeggio starts on the word's note and each letter moves -2 to +2 from there
            const arpeggio = [];
            let arpPosition = position;
            for (const alphabetNum of letters) {
                arpeggio.push(ROOT + penta(arpPosition));
                arpPosition = bounce(arpPosition + (alphabetNum % 5) - 2);
            }
            arpeggios.push(arpeggio);
        }

        // Character mode: each character is one step
        // For every word in `group`
        else for (let wordIndex = 0; wordIndex < group.length; wordIndex++) {
            const word = group[wordIndex];

            // Whitespace between words is a rest
            if (wordIndex > 0) melody.push(null);

            // For every character in `word`
            for (let charIndex = 0; charIndex < word.length; charIndex++) {
                const alphabetNum = snapToZero(word.charCodeAt(charIndex));

                // Non-alphabet is a rest
                if (alphabetNum < 0) { melody.push(null); continue; }

                // Compute note position 
                position += (alphabetNum % 5) - 2;
                // bounce off the top of `RANGE`
                if (position > RANGE) position = 2 * RANGE - position; 
                // bounce off the bottom of `RANGE`
                else if (position < 0) position = -position; 
                
                // Append in `melody` the note position
                melody.push(ROOT + penta(position));
            }
        }
        // Adds rests to the end if melody doesn't exactly fill a bar
        while (melody.length % BAR !== 0) melody.push(null);
 
        // -----------------------------------------------------------------------------
        // Chord: First group of each phase starts on [0], other groups pick [1] [2] [3]

        const chord = isPhaseStart ?
            CHORDS[0] : CHORDS[1 + (sumCodes(groups[groupIndex]) % 3)];

        // Check if chords are in use
        if (useChords) {
            // Compute chord note numbers and send to outlet 1
            // by having step as the first element, it becomes the index within `coll` entry
            outlet(1, [step].concat(chord.map(degree => PAD_ROOT + degree + transpose)));
        }
 
        // ---------------------------------------------------------------------------
        // Bass: new root at the start of each phase

        if (useBass && isPhaseStart) {
            outlet(2, step, BASS_ROOT + transpose);
        }

        // ---------------------------------------------------------------------------
        // Melody Loop: Play repeated melody for establishing a pattern

        // For every repeat
        for (let repeat = 0; repeat < LOOPS; repeat++) {
            // For every note
            for (let melodyIndex = 0; melodyIndex < melody.length; melodyIndex++) {
                // If melody is not a rest
                if (melody[melodyIndex] !== null) {
                    // Word mode Middle: output arpeggio as <note> <delay ms> pairs spread evenly within the step
                    if (useWordMode && !isAOrC) {
                        const arpeggio = arpeggios[melodyIndex];
                        const entry = [step + melodyIndex];
                        for (let noteIndex = 0; noteIndex < arpeggio.length; noteIndex++) {
                            entry.push(arpeggio[noteIndex] + transpose, Math.round(noteIndex * STEP_MS / arpeggio.length));
                        }
                        outlet(4, entry);
                    }
                    // Output melody note number
                    else outlet(0, step + melodyIndex, melody[melodyIndex] + transpose);
                }
            }
            // Add melody length to step so next repetition starts right after it
            // aligns chord and bass (if `useBass`) to the next set of melody
            step += melody.length;
        }
    }
 
    // Resolve on tonic and let it ring for two bars
    outlet(0, step, ROOT);
    if (useChords) outlet(1, [step].concat(CHORDS[0].map(degree => PAD_ROOT + degree)));
    if (useBass) outlet(2, step, BASS_ROOT);
    step += BAR * 2;

    // Outputs total lengh of the piece in steps
    outlet(3, step);
}
