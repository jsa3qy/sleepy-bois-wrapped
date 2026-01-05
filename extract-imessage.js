#!/usr/bin/env node

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Configuration
const CHAT_ID = 39; // Sleepy Bois chat
const YEAR = 2025;
const DB_PATH = process.env.HOME + '/Library/Messages/chat.db';
const SEPARATOR = '|||';

// Name mappings
const NAME_MAPPINGS = {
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

// Your messages (is_from_me=1) will be labeled as "Jesse"
const MY_NAME = 'Jesse';

// Tapback type codes
const TAPBACK_TYPES = {
    2000: 'Loved',
    2001: 'Liked',
    2002: 'Disliked',
    2003: 'Laughed',
    2004: 'Emphasized',
    2005: 'Questioned',
};

function sql(query) {
    try {
        const result = execSync(`sqlite3 -separator '${SEPARATOR}' "${DB_PATH}" "${query}"`, {
            encoding: 'utf-8',
            maxBuffer: 100 * 1024 * 1024
        });
        return result.trim();
    } catch (e) {
        console.error('SQL Error:', e.message);
        return '';
    }
}

function getName(handle) {
    if (!handle || handle === '') return 'Unknown';
    if (NAME_MAPPINGS[handle]) return NAME_MAPPINGS[handle];
    return handle;
}

console.log('Extracting messages from Sleepy Bois for 2025...\n');

// Get all regular messages (not tapbacks) from 2025
// Column order: ROWID, guid, timestamp, is_from_me, handle, text
const messagesQuery = `
SELECT
    m.ROWID,
    m.guid,
    datetime(m.date/1000000000 + 978307200, 'unixepoch', 'localtime'),
    m.is_from_me,
    COALESCE(h.id, ''),
    REPLACE(REPLACE(m.text, CHAR(10), ' '), CHAR(13), ' ')
FROM message m
LEFT JOIN handle h ON m.handle_id = h.ROWID
JOIN chat_message_join cmj ON m.ROWID = cmj.message_id
WHERE cmj.chat_id = ${CHAT_ID}
    AND datetime(m.date/1000000000 + 978307200, 'unixepoch', 'localtime') >= '${YEAR}-01-01'
    AND datetime(m.date/1000000000 + 978307200, 'unixepoch', 'localtime') < '${YEAR + 1}-01-01'
    AND (m.associated_message_type = 0 OR m.associated_message_type IS NULL)
    AND m.text IS NOT NULL
    AND m.text != ''
ORDER BY m.date ASC
`.replace(/\n/g, ' ');

const messagesRaw = sql(messagesQuery);
const messageLines = messagesRaw.split('\n').filter(l => l.trim());

console.log(`Found ${messageLines.length} messages`);

// Build message lookup by guid
const messagesByGuid = {};
const messages = [];
const uniqueHandles = new Set();

messageLines.forEach(line => {
    const parts = line.split(SEPARATOR);
    if (parts.length < 6) return;

    const [rowid, guid, timestamp, isFromMe, handle, ...textParts] = parts;
    const text = textParts.join(SEPARATOR); // rejoin in case text had separator in it

    if (handle && handle !== '') {
        uniqueHandles.add(handle);
    }

    const msg = {
        rowid,
        guid,
        timestamp,
        text,
        sender: isFromMe === '1' ? MY_NAME : getName(handle),
        handle: handle,
        tapbacks: []
    };

    messages.push(msg);
    messagesByGuid[guid] = msg;
});

// Get all tapbacks for these messages
console.log('Fetching tapbacks...');

const tapbacksQuery = `
SELECT
    m.associated_message_guid,
    m.associated_message_type,
    m.is_from_me,
    COALESCE(h.id, '')
FROM message m
LEFT JOIN handle h ON m.handle_id = h.ROWID
JOIN chat_message_join cmj ON m.ROWID = cmj.message_id
WHERE cmj.chat_id = ${CHAT_ID}
    AND datetime(m.date/1000000000 + 978307200, 'unixepoch', 'localtime') >= '${YEAR}-01-01'
    AND datetime(m.date/1000000000 + 978307200, 'unixepoch', 'localtime') < '${YEAR + 1}-01-01'
    AND m.associated_message_type >= 2000
    AND m.associated_message_type <= 2005
`.replace(/\n/g, ' ');

const tapbacksRaw = sql(tapbacksQuery);
const tapbackLines = tapbacksRaw.split('\n').filter(l => l.trim());

console.log(`Found ${tapbackLines.length} tapbacks`);

tapbackLines.forEach(line => {
    const parts = line.split(SEPARATOR);
    if (parts.length < 4) return;

    const [guidRef, typeCode, isFromMe, handle] = parts;

    if (handle && handle !== '') {
        uniqueHandles.add(handle);
    }

    // The guid reference format is "p:0/GUID" or "bp:GUID" - extract the actual guid
    let actualGuid = guidRef;
    if (guidRef.includes('/')) {
        actualGuid = guidRef.split('/')[1];
    } else if (guidRef.startsWith('bp:')) {
        actualGuid = guidRef.substring(3);
    }

    const reactionType = TAPBACK_TYPES[parseInt(typeCode)];
    if (!reactionType) return;

    const reactor = isFromMe === '1' ? MY_NAME : getName(handle);

    // Find the original message
    const originalMsg = messagesByGuid[actualGuid];
    if (originalMsg) {
        originalMsg.tapbacks.push({
            type: reactionType,
            by: reactor
        });
    }
});

// Format output for preprocess.js
console.log('Formatting output...');

function formatTimestamp(ts) {
    // Convert "2025-01-15 14:30:45" to "Jan 15, 2025 2:30:45 PM"
    const d = new Date(ts.replace(' ', 'T'));
    if (isNaN(d)) return ts;

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months[d.getMonth()];
    const day = d.getDate();
    const year = d.getFullYear();
    let hours = d.getHours();
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    const mins = d.getMinutes().toString().padStart(2, '0');
    const secs = d.getSeconds().toString().padStart(2, '0');

    return `${month} ${day}, ${year} ${hours}:${mins}:${secs} ${ampm}`;
}

let output = '';
messages.forEach(msg => {
    // Skip messages that are just attachments (start with \uFFFC)
    if (!msg.text || msg.text.trim() === '' || msg.text.trim() === '\uFFFC') return;

    output += formatTimestamp(msg.timestamp) + '\n';
    output += msg.sender + '\n';
    output += msg.text + '\n';

    if (msg.tapbacks.length > 0) {
        output += 'Tapbacks:\n';
        msg.tapbacks.forEach(tb => {
            output += `${tb.type} by ${tb.by}\n`;
        });
    }
    output += '\n';
});

const outputPath = path.join(__dirname, 'sleepy-bois-2025.txt');
fs.writeFileSync(outputPath, output);

console.log(`\nDone! Output written to ${outputPath}`);
console.log(`\n${'='.repeat(50)}`);
console.log('IMPORTANT: Add these handles to NAME_MAPPINGS in this script:');
console.log('(Then re-run to get proper names)\n');

uniqueHandles.forEach(h => {
    if (!NAME_MAPPINGS[h]) {
        console.log(`    '${h}': '',`);
    }
});
