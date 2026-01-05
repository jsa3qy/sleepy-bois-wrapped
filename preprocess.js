#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

// User name mappings - normalize different names to canonical versions
const NAME_MAPPINGS = {
    'Me': 'Jesse',
    '+17039639141': 'Adi',
    '+15714990387': 'Andrew',
    '+15209077478': 'Connor',
    'gshellady23@gmail.com': 'Geoff',
    '+15712089025': 'Morgan',
    '+17737710842': 'Shubs',
    'shubham.patel23@yahoo.com': 'Shubs',
    '+17037324025': 'Steve',
    '+15712293660': 'Will',
};

// Check for input file argument
const inputFile = process.argv[2];
if (!inputFile) {
    console.error('Usage: node preprocess.js <input.txt>');
    console.error('Example: node preprocess.js messages.txt');
    process.exit(1);
}

if (!fs.existsSync(inputFile)) {
    console.error(`Error: File not found: ${inputFile}`);
    process.exit(1);
}

console.log(`Reading ${inputFile}...`);
const text = fs.readFileSync(inputFile, 'utf-8');
const lines = text.split('\n');

console.log(`Parsing ${lines.length.toLocaleString()} lines...`);

// Regex patterns
const timestampRegex = /^([A-Z][a-z]{2} \d{1,2}, \d{4}\s+\d{1,2}:\d{2}:\d{2} [AP]M)/;
const timestampWithReadRegex = /^([A-Z][a-z]{2} \d{1,2}, \d{4}\s+\d{1,2}:\d{2}:\d{2} [AP]M)\s*(\(Read by you.*\))?$/;
const timestampWithMessageRegex = /^([A-Z][a-z]{2} \d{1,2}, \d{4}\s+\d{1,2}:\d{2}:\d{2} [AP]M)\s+(.+)$/;
const tapbackRegex = /^(Loved|Liked|Laughed|Emphasized|Disliked|Questioned) by (.+)$/;
const editedRegex = /^Edited \d+ seconds later:\s*(.*)$/;
const systemMessageRegex = /(You added|renamed the conversation|left the conversation|removed from the conversation)/;
const mediaPathRegex = /^\/Users\/.*\/Library\//;

// State
const messages = [];
const users = new Set();
let currentMessage = null;
let inTapbacks = false;
let currentTapbacks = [];
let expectingSender = false;

function saveCurrentMessage() {
    if (currentMessage && currentMessage.sender) {
        currentMessage.reactions = [...currentTapbacks];
        messages.push(currentMessage);
    }
    currentMessage = null;
    currentTapbacks = [];
    inTapbacks = false;
    expectingSender = false;
}

function cleanUsername(name) {
    let cleaned = name.trim();

    // Check for direct mapping first (before any cleaning)
    if (NAME_MAPPINGS[cleaned]) {
        return NAME_MAPPINGS[cleaned];
    }

    // Check if it's a phone number with a name after it
    if (cleaned.startsWith('+')) {
        // Check if the full phone number is in mappings
        const phoneMatch = cleaned.match(/^(\+\d+)/);
        if (phoneMatch && NAME_MAPPINGS[phoneMatch[1]]) {
            return NAME_MAPPINGS[phoneMatch[1]];
        }
        // Otherwise extract the name part
        const parts = cleaned.split(' ');
        if (parts.length > 1) {
            cleaned = parts.slice(1).join(' ');
        }
    }

    // Check if it's just an email address
    if (cleaned.match(/^\S+@\S+\.\S+$/)) {
        if (NAME_MAPPINGS[cleaned]) {
            return NAME_MAPPINGS[cleaned];
        }
    }

    // Remove email suffix (e.g., "Elijah Judge elijahgjudge@gmail.com" -> "Elijah Judge")
    cleaned = cleaned.replace(/\s+\S+@\S+\.\S+$/, '');

    // Final check for mapping after cleaning
    if (NAME_MAPPINGS[cleaned]) {
        return NAME_MAPPINGS[cleaned];
    }

    return cleaned;
}

for (let i = 0; i < lines.length; i++) {
    // Trim indentation but preserve the line content
    const line = lines[i].trim();
    if (!line) continue;

    // Skip media paths
    if (mediaPathRegex.test(line)) {
        continue;
    }

    // Skip "Tapbacks:" header
    if (line === 'Tapbacks:') {
        inTapbacks = true;
        continue;
    }

    // Check for tapback line
    const tapbackMatch = line.match(tapbackRegex);
    if (tapbackMatch) {
        inTapbacks = true;
        const reactionType = tapbackMatch[1];
        let reactor = cleanUsername(tapbackMatch[2]);
        currentTapbacks.push({
            type: reactionType,
            by: reactor
        });
        users.add(reactor);
        continue;
    }

    // Check for "Edited X seconds later:" - this is message content, not a username
    const editedMatch = line.match(editedRegex);
    if (editedMatch) {
        // This is an edit of the current message - we can use this as the message text
        // or just skip it (the original is usually on the previous line)
        // For now, let's keep the edited version as it's more accurate
        if (currentMessage && editedMatch[1]) {
            currentMessage.text = editedMatch[1];
        }
        continue;
    }

    // Check if this is a timestamp line with just a read receipt (no message)
    const timestampOnlyMatch = line.match(timestampWithReadRegex);
    if (timestampOnlyMatch && timestampOnlyMatch[1]) {
        // This starts a new message
        saveCurrentMessage();
        currentMessage = {
            timestamp: timestampOnlyMatch[1],
            sender: null,
            text: ''
        };
        expectingSender = true;
        inTapbacks = false;
        continue;
    }

    // Check if this is a timestamp line with message content
    const timestampWithMsgMatch = line.match(timestampWithMessageRegex);
    if (timestampWithMsgMatch) {
        const timestamp = timestampWithMsgMatch[1];
        const content = timestampWithMsgMatch[2];

        // Check if it's a system message
        if (systemMessageRegex.test(content)) {
            continue;
        }

        // If we're expecting a sender and this has a timestamp with content,
        // the content is likely the message text (sender already set on previous line parsing)
        if (currentMessage && currentMessage.sender && !currentMessage.text) {
            currentMessage.text = content;
            expectingSender = false;
        } else if (currentMessage && !currentMessage.sender) {
            // Sometimes the format is: timestamp line, then timestamp+message line
            // In this case we still need a sender - peek at next line
            // For now, store the text and mark we need sender
            currentMessage.text = content;
        }
        continue;
    }

    // If we're in tapbacks mode, skip non-tapback lines
    if (inTapbacks) {
        // Check if this might be a new message starting
        if (timestampRegex.test(line)) {
            inTapbacks = false;
            // Re-process this line
            i--;
        }
        continue;
    }

    // If we're expecting a sender name
    if (expectingSender && currentMessage && !currentMessage.sender) {
        // Check it's not a system message embedded in the text
        if (!systemMessageRegex.test(line) && !line.startsWith('Edited ')) {
            const sender = cleanUsername(line);
            if (sender && sender !== 'Me') {
                users.add(sender);
            } else if (sender === 'Me') {
                users.add('Me');
            }
            currentMessage.sender = sender;
            expectingSender = false;
        }
        continue;
    }

    // Otherwise, this is message text
    if (currentMessage && currentMessage.sender) {
        if (currentMessage.text) {
            currentMessage.text += ' ' + line;
        } else {
            currentMessage.text = line;
        }
    }
}

// Save the last message
saveCurrentMessage();

console.log(`Found ${messages.length.toLocaleString()} messages from ${users.size} users`);

// Build user stats
const userStats = {};
users.forEach(user => {
    userStats[user] = {
        messagesSent: 0,
        charactersSent: 0,
        reactionsGiven: 0,
        reactionsReceived: 0,
        reactionTypesGiven: {},
        reactionTypesReceived: {},
        reactorsToMe: {},
        reactedTo: {},
        topReactedMessages: [],
        seasonCounts: { Spring: 0, Summer: 0, Fall: 0, Winter: 0 }
    };
});

console.log('Computing statistics...');

messages.forEach(msg => {
    const sender = msg.sender;
    if (!userStats[sender]) return;

    const stats = userStats[sender];
    stats.messagesSent++;
    stats.charactersSent += (msg.text || '').length;

    // Track season
    const msgDate = new Date(msg.timestamp);
    if (!isNaN(msgDate)) {
        const month = msgDate.getMonth(); // 0-11
        // Spring: Mar-May (2-4), Summer: Jun-Aug (5-7), Fall: Sep-Nov (8-10), Winter: Dec-Feb (11,0,1)
        if (month >= 2 && month <= 4) stats.seasonCounts.Spring++;
        else if (month >= 5 && month <= 7) stats.seasonCounts.Summer++;
        else if (month >= 8 && month <= 10) stats.seasonCounts.Fall++;
        else stats.seasonCounts.Winter++;
    }

    // Track messages with reactions
    if (msg.reactions.length > 0 && msg.text && msg.text.length > 0) {
        const lowerText = msg.text.toLowerCase();
        if (!lowerText.includes('this message responded to an earlier message') &&
            !lowerText.startsWith('sticker from') &&
            !lowerText.startsWith('normal sticker from') &&
            !lowerText.startsWith('/users/')) {
            // Group reactions by type
            const reactionsByType = {};
            msg.reactions.forEach(r => {
                reactionsByType[r.type] = (reactionsByType[r.type] || 0) + 1;
            });
            stats.topReactedMessages.push({
                text: msg.text,
                totalCount: msg.reactions.length,
                reactionsByType
            });
        }
    }

    // Process reactions
    msg.reactions.forEach(reaction => {
        const reactor = reaction.by;
        const type = reaction.type;

        // Sender received a reaction
        stats.reactionsReceived++;
        stats.reactionTypesReceived[type] = (stats.reactionTypesReceived[type] || 0) + 1;
        stats.reactorsToMe[reactor] = stats.reactorsToMe[reactor] || {};
        stats.reactorsToMe[reactor][type] = (stats.reactorsToMe[reactor][type] || 0) + 1;

        // Reactor gave a reaction
        if (userStats[reactor]) {
            const reactorStats = userStats[reactor];
            reactorStats.reactionsGiven++;
            reactorStats.reactionTypesGiven[type] = (reactorStats.reactionTypesGiven[type] || 0) + 1;
            reactorStats.reactedTo[sender] = reactorStats.reactedTo[sender] || {};
            reactorStats.reactedTo[sender][type] = (reactorStats.reactedTo[sender][type] || 0) + 1;
        }
    });
});

// Filter out invalid users
const IGNORED_USERS = ['all'];

// Compute global leaderboards (all users, excluding invalid ones)
const messageLeaderboard = Object.entries(userStats)
    .filter(([name]) => !IGNORED_USERS.includes(name.toLowerCase()))
    .map(([name, s]) => ({ name, count: s.messagesSent }))
    .sort((a, b) => b.count - a.count);

const reactorLeaderboard = Object.entries(userStats)
    .filter(([name]) => !IGNORED_USERS.includes(name.toLowerCase()))
    .map(([name, s]) => ({ name, count: s.reactionsGiven }))
    .sort((a, b) => b.count - a.count);

// Get date range (avoid spread operator for large arrays)
let minDate = null;
let maxDate = null;
messages.forEach(m => {
    const d = new Date(m.timestamp);
    if (!isNaN(d)) {
        if (!minDate || d < minDate) minDate = d;
        if (!maxDate || d > maxDate) maxDate = d;
    }
});
minDate = minDate || new Date();
maxDate = maxDate || new Date();

// Compute per-user analytics
const userAnalytics = {};
Object.entries(userStats).forEach(([user, stats]) => {
    // Favorite reaction given
    let favoriteReaction = 'None';
    let maxReactionCount = 0;
    Object.entries(stats.reactionTypesGiven).forEach(([type, count]) => {
        if (count > maxReactionCount) {
            maxReactionCount = count;
            favoriteReaction = type;
        }
    });

    // Top 5 for each reaction type
    const reactionTypes = ['Loved', 'Liked', 'Laughed', 'Questioned', 'Disliked'];
    const topByReaction = {};

    reactionTypes.forEach(type => {
        topByReaction[type] = Object.entries(stats.reactorsToMe)
            .map(([person, reactions]) => ({
                name: person,
                count: reactions[type] || 0
            }))
            .filter(r => r.count > 0)
            .sort((a, b) => b.count - a.count)
            .slice(0, 5);
    });

    // Find top season
    let topSeason = { name: 'Summer', count: 0 };
    Object.entries(stats.seasonCounts).forEach(([season, count]) => {
        if (count > topSeason.count) {
            topSeason = { name: season, count };
        }
    });

    userAnalytics[user] = {
        messagesSent: stats.messagesSent,
        charactersSent: stats.charactersSent,
        reactionsGiven: stats.reactionsGiven,
        reactionsReceived: stats.reactionsReceived,
        favoriteReaction,
        topReactedMessages: stats.topReactedMessages
            .sort((a, b) => b.totalCount - a.totalCount)
            .slice(0, 5),
        topByReaction,
        topSeason
    };
});

// Compute group stats
const groupStats = {
    totalMessages: messages.length,
    totalCharacters: Object.values(userStats).reduce((sum, s) => sum + s.charactersSent, 0),
    totalReactions: Object.values(userStats).reduce((sum, s) => sum + s.reactionsGiven, 0),
    totalUsers: users.size,
    mostActiveDay: null,
    busiestHour: null
};

// Find most active day and busiest hour
const dayCount = {};
const hourCount = {};
messages.forEach(m => {
    const d = new Date(m.timestamp);
    if (!isNaN(d)) {
        const dayKey = d.toLocaleDateString('en-US', { weekday: 'long' });
        const hour = d.getHours();
        dayCount[dayKey] = (dayCount[dayKey] || 0) + 1;
        hourCount[hour] = (hourCount[hour] || 0) + 1;
    }
});

let maxDayCount = 0;
Object.entries(dayCount).forEach(([day, count]) => {
    if (count > maxDayCount) {
        maxDayCount = count;
        groupStats.mostActiveDay = day;
    }
});

let maxHourCount = 0;
Object.entries(hourCount).forEach(([hour, count]) => {
    if (count > maxHourCount) {
        maxHourCount = count;
        const h = parseInt(hour);
        const ampm = h >= 12 ? 'PM' : 'AM';
        const hour12 = h % 12 || 12;
        groupStats.busiestHour = `${hour12} ${ampm}`;
    }
});

// Final output
const output = {
    meta: {
        totalMessages: messages.length,
        totalUsers: users.size,
        dateRange: {
            start: minDate.toISOString(),
            end: maxDate.toISOString(),
            display: `${minDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })} - ${maxDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`
        },
        generatedAt: new Date().toISOString()
    },
    groupStats,
    users: Array.from(users)
        .filter(name => !IGNORED_USERS.includes(name.toLowerCase()))
        .sort((a, b) => {
            return (userStats[b]?.messagesSent || 0) - (userStats[a]?.messagesSent || 0);
        }),
    leaderboards: {
        messages: messageLeaderboard,
        reactions: reactorLeaderboard
    },
    userAnalytics
};

const outputPath = path.join(__dirname, 'data.json');
fs.writeFileSync(outputPath, JSON.stringify(output, null, 2));

console.log(`\nDone! Output written to ${outputPath}`);
console.log(`\nTop 5 message senders:`);
messageLeaderboard.slice(0, 5).forEach((item, i) => {
    console.log(`  ${i + 1}. ${item.name}: ${item.count.toLocaleString()} messages`);
});
