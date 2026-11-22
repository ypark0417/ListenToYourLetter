/* 

    Listen to your Letter: Algorithmic Composition System That Translates Letters to Music

    This is a JavaScript (V8) script for Max
        - Load with [v8 listenToYourLetter_v1.js] on Max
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

        3. Make sections of groups that will be the greater musical structure
            - Always 3 sections whenever 3 or more groups: Beginning - Middle - End
                - Middle has a key change, Beginning and End stays diatonic
                - Fewer than 3 groups means fewer sections
                    - 1 group is a single section; 2 groups are a beginning and an end, both in the home key
            - Each section gets 1/3 of the groups
                - When the count doesn't divide by 3, the earlier sections get the extra group
                    - (ex) 10 groups split 4 / 3 / 3
            - Each section still starts on `CHORDS[0]` with a new root

        4. Turn each letter into a melody note
            - Letters are mapped to 0-25 by `snapToZero()`, case-insensitive
                - Non-letters (space, punctuation, digits, etc.) become a rest
            - Each letter moves the melody -1 to +1 pentatonic steps from the previous note
                - position += (alphabetNum % 3) - 1;
                - The melody continues from group to group, starting in the middle of the range
            - Notes stay within two octaves of major pentatonic (`RANGE`), bouncing back at the top and bottom
            - `penta()` converts the scale position to semitones above `ROOT`

        5. Make each pattern loop in a set rhythm
            - One letter = one step = one 8th note
            - Each pattern is padded with rests to whole bars of 8 steps (`BAR`)
            - Each pattern plays `LOOPS` (2) times before the next group starts

        6. Layer chords and bass under the melody
            - Chord: one chord per group, held for both loops of the pattern
                - First group of each section: `CHORDS[0]`
                - Other groups: one of `CHORDS[1]`-`CHORDS[3]`, chosen by `sumCodes() % 3`
                    - Same words always give the same chord
                - Voiced from `PAD_ROOT`
            - Bass: one note at the start of each section, only when there are 2+ sections
                - Plays the tonic of that section's key from `BASS_ROOT`
            - In the Middle section, melody, chords and bass are all transposed by `KEY_OFFSET[0]`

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
        outlet 2 : [coll bass]  entries: <step> <midi note>     (only when there are 2+ sections)
        outlet 3 : total number of steps (use it to stop playback)

    step = division defined in `metro`
*/

autowatch = 1;  // Max reloads the .js file immediately
inlets = 1;     // Total number of inlets coming into this script
outlets = 4;    // Total number of outlects coming out from this script

const ROOT = 60;        // melody key centre (C4)
const PAD_ROOT = 48;    // chord voicing centre (C3)
const BASS_ROOT = 36;   // bass / drone (C2)
const PENTA = [0, 2, 4, 7, 9];  // major pentatonic
const RANGE = 10;       // pentatonic positions 0..10 = two octaves
const BAR = 8;          // patterns are padded to whole bars of 8 steps
const PHRASE = BAR * 2; // patterns are padded to whole phrases of 2 bars
const LOOPS = 2;        // how many times each pattern repeats
const SECTION = 4;      // groups per section
const FEW_WORDS = 3;    // at or below this, each word is its own pattern
const MAX_CHARS = 300;  //character limit: above this is not processed
const GLOBAL_KEY = [0, -2, -1, 1, 2];  // global key offset (C, Bb, B, Db, D)

// Key offsets for the "middle" sections (first and last section stay home)
// Only transposes up since when tested with transposing down, kills the sense of progression
const KEY_OFFSET = [1, 2, 3];

// Chords: Imaj13, iiim11, IVmaj7, ii7sus4
// CHORDS[0] is always the first chord within a section, the rest is chosen by algorithm among the remaining three
const CHORDS = [[0, 4, 9, 11], [2, 4, 7, 9], [0, 4, 5, 9], [2, 7, 9, 12]];
// Root of each chord in `CHORDS` for the bass: I = C, iii = E, IV = F, ii = D
const CHORD_ROOTS = [0, 4, 5, 2];

// Max automatically passes input argument that is a `text` selector to function named `text`
    // Pack input text arguments into one list
function text(...text) {
    // Join list elements into one single string, cut to `MAX_CHARS`, then build
    main(text.join(" ").slice(0, MAX_CHARS));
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

function main(letter) {
    // split letter into array of words by whitespace and remove elelments that are empty, then return the array
    const words = letter.split(/\s+/).filter(word => word.length > 0);
    // if letter is empty, return
    if (words.length === 0) return;
    
    // pick random GLOBAL_KEY index
    const globalKey = GLOBAL_KEY[Math.floor(Math.random() * GLOBAL_KEY.length)];
    // pick random KEY_OFFSET index
    const keyOffset = KEY_OFFSET[Math.floor(Math.random() * KEY_OFFSET.length)];
 
    // Words -> Groups
    // set how many words per group depending on letter length
    const groupSize = words.length <= FEW_WORDS ? 1 : 2;
    const groups = [];
    // iterate through `words` and group elements
    for (let start = 0; start < words.length; start += groupSize) {
        // append an element containing either 1 or 2 words to `groups`
        groups.push(words.slice(start, start + groupSize));
    }

    // Groups -> Sections
    // set section count depending on the group length, max is 3
    const sectionCount = groups.length < 3 ? groups.length : 3;
    const useChords = groupSize > 1;
    const useBass = sectionCount > 1;

    // Send "clear" message to `coll` that will be connected to outlets 0-2
    outlet(0, "clear");
    outlet(1, "clear");
    outlet(2, "clear");

    // Current position in time
    // length of each step is set by `metro` in max
    let step = 0;
    // Current melody position within scale
    // start in the middle of the range to allow both +/- position offset
    let position = 5; 
    // For section change edge detection
    let previousSection = -1;

    // For every group in `groups`
    for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
        // Compute which section (0, 1, 2) this group is in (Each section = 1/3 of total letter)
        const section = Math.floor(sectionCount * groupIndex / groups.length);

        // Determine if this group needs transpostion
        const isAOrC = section === 0 || section === sectionCount - 1;
        
        // Set key
        const transpose = globalKey + (isAOrC ? 0 : keyOffset);

        // Check if the group transitioned into a different section
        const isSectionStart = section !== previousSection;
        previousSection = section;
 
        // ---------------------------------------------------------------------------
        // Melody Generation: Each character moves -2 to +2 on pentatonic scale from the last note

        const melody = [];
        const group = groups[groupIndex];
        // For every word in `group`
        for (let wordIndex = 0; wordIndex < group.length; wordIndex++) {
            const word = group[wordIndex];

            // Whitespace between words is a rest
            if (wordIndex > 0) melody.push(null);

            // For every character in `word`
            for (let charIndex = 0; charIndex < word.length; charIndex++) {
                const alphabetNum = snapToZero(word.charCodeAt(charIndex));

                // Non-alphabet is a rest
                if (alphabetNum < 0) { melody.push(null); continue; }

                // Compute note position 
                position += (alphabetNum % 3) - 1;
                // bounce off the top of `RANGE` to one step below the top note
                if (position > RANGE) position = RANGE - 1;
                // bounce off the bottom of `RANGE` to one step above the bottom note
                else if (position < 0) position = 1;
                
                // Append in `melody` the note position
                melody.push(ROOT + penta(position));
            }
        }
        // Adds rests to the end if melody doesn't exactly fill a phrase
        while (melody.length % PHRASE !== 0) melody.push(null);

        // -----------------------------------------------------------------------------
        // Chord: First group of each section starts on [0], other groups pick [1] [2] [3]

        const chordIndex = isSectionStart ?
            0 : 1 + (sumCodes(groups[groupIndex]) % 3);
        const chord = CHORDS[chordIndex];

        // Check if chords are in use
        if (useChords) {
            // Compute chord note numbers and send to outlet 1
            // by having step as the first element, it becomes the index within `coll` entry
            outlet(1, [step].concat(chord.map(degree => PAD_ROOT + degree + transpose)));
        }

        // ---------------------------------------------------------------------------
        // Bass: new root at the start of each section

        if (useBass) {
            outlet(2, step, BASS_ROOT + CHORD_ROOTS[chordIndex] + transpose);
        }

        // ---------------------------------------------------------------------------
        // Melody Loop: Play repeated melody for establishing a pattern

        // For every repeat
        for (let repeat = 0; repeat < LOOPS; repeat++) {
            // For every note
            for (let melodyIndex = 0; melodyIndex < melody.length; melodyIndex++) {
                // If melody is not a rest
                if (melody[melodyIndex] !== null) {
                    // Output melody note number
                    outlet(0, step + melodyIndex, melody[melodyIndex] + transpose);
                }
            }
            // Add melody length to step so next repetition starts right after it
            // aligns chord and bass (if `useBass`) to the next set of melody
            step += melody.length;
        }
    }

    // Resolve on tonic and let it ring for two bars
    outlet(0, step, ROOT + globalKey);
    if (useChords) outlet(1, [step].concat(CHORDS[0].map(degree => PAD_ROOT + degree + globalKey)));
    if (useBass) outlet(2, step, BASS_ROOT + globalKey);
    step += BAR * 2;

    // Outputs total lengh of the piece in steps
    outlet(3, step);
}
