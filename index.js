const axios = require('axios');
require('dotenv').config();

const TelegramBot = require('node-telegram-bot-api');
const express = require('express');
const cors = require('cors');

const connectDB = require('./database/mongo');
const Driver = require('./models/Driver');
const Ride = require('./models/Ride');

const app = express();
app.use(cors());
app.use(express.json());

// =========================
// CONNECT DATABASE
// =========================
connectDB();

// =========================
// TELEGRAM BOT
// =========================
const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });
console.log('🚀 QuickRide Running');

// =========================
// START
// =========================
bot.onText(/\/start/, async (msg) => {
    await bot.sendMessage(
        msg.chat.id,
        `🚖 Welcome\n\nChoose account type:`,
        {
            reply_markup: {
                keyboard: [
                    ['🚖 Customer'],
                    ['🚗 Driver']
                ],
                resize_keyboard: true
            }
        }
    );
});

// =========================
// CUSTOMER MENU
// =========================
bot.onText(/🚖 Customer/, async (msg) => {
    await bot.sendMessage(
        msg.chat.id,
        '🚖 Customer Dashboard',
        {
            reply_markup: {
                keyboard: [
                    ['🚖 Book Ride'],
                    ['📞 Support']
                ],
                resize_keyboard: true
            }
        }
    );
});

// =========================
// DRIVER MENU
// =========================
bot.onText(/🚗 Driver/, async (msg) => {
    try {
        let driver = await Driver.findOne({ telegramId: msg.from.id });

        if (!driver) {
            driver = await Driver.create({
                telegramId: msg.from.id,
                name: msg.from.first_name,
                username: msg.from.username,
                online: false,
                currentRide: false,
                carMake: 'Toyota',
                carModel: 'Corolla',
                carColor: 'White',
                plateNumber: 'ABC-123'
            });
        }

        await bot.sendMessage(
            msg.chat.id,
            `🚗 Driver Dashboard\n\n🚘 ${driver.carColor} ${driver.carMake} ${driver.carModel}\n\n🔢 ${driver.plateNumber}`,
            {
                reply_markup: {
                    keyboard: [
                        ['🟢 Go Online'],
                        ['🔴 Go Offline'],
                        ['📍 Send Location'],
                        ['📞 Support']
                    ],
                    resize_keyboard: true
                }
            }
        );
    } catch (err) {
        console.log(err);
    }
});

// =========================
// GO ONLINE
// =========================
bot.onText(/🟢 Go Online/, async (msg) => {
    try {
        const driver = await Driver.findOne({ telegramId: msg.from.id });
        if (!driver) {
            return await bot.sendMessage(msg.chat.id, '❌ Driver not found.');
        }

        driver.online = true;
        driver.currentRide = false;
        await driver.save();

        await bot.sendMessage(msg.chat.id, '✅ You are now ONLINE');
    } catch (err) {
        console.log(err);
    }
});

// =========================
// GO OFFLINE
// =========================
bot.onText(/🔴 Go Offline/, async (msg) => {
    try {
        const driver = await Driver.findOne({ telegramId: msg.from.id });
        if (!driver) {
            return await bot.sendMessage(msg.chat.id, '❌ Driver not found.');
        }

        driver.online = false;
        await driver.save();

        await bot.sendMessage(msg.chat.id, '🔴 You are now OFFLINE');
    } catch (err) {
        console.log(err);
    }
});

// =========================
// BOOK RIDE
// =========================
bot.onText(/🚖 Book Ride/, async (msg) => {
    await bot.sendMessage(
        msg.chat.id,
        `🚖 Welcome To A1 Oakville Taxi\n\nFormat:\n\nPickup: Address\nDrop: Address`
    );
});

// =========================
// SEND LOCATION
// =========================
bot.onText(/📍 Send Location/, async (msg) => {
    await bot.sendMessage(msg.chat.id, '📍 Send your live location from Telegram attachments.');
});

// =========================
// SUPPORT
// =========================
bot.onText(/📞 Support/, async (msg) => {
    await bot.sendMessage(msg.chat.id, '📞 Support will contact you shortly.');
});

// =========================
// LOCATION UPDATE
// =========================
bot.on('location', async (msg) => {
    try {
        const driver = await Driver.findOne({ telegramId: msg.from.id });
        if (!driver) {
            return await bot.sendMessage(msg.chat.id, '❌ Enable Driver mode first.');
        }

        driver.latitude = msg.location.latitude;
        driver.longitude = msg.location.longitude;
        await driver.save();

        await bot.sendMessage(msg.chat.id, '✅ Location updated.');
    } catch (err) {
        console.log(err);
    }
});

// =========================
// HANDLE TELEGRAM BOOKINGS
// =========================
bot.on('message', async (msg) => {
    try {
        if (!msg.text || !msg.text.includes('Pickup')) return;

        const pickupMatch = msg.text.match(/Pickup:\s*(.+)/i);
        const dropMatch = msg.text.match(/Drop:\s*(.+)/i);

        if (!pickupMatch || !dropMatch) {
            return await bot.sendMessage(msg.chat.id, '❌ Invalid booking format.');
        }

        const pickup = pickupMatch[1].trim();
        const dropoff = dropMatch[1].trim();

        // GEOCODE LOCATION SESSIONS
        const pickupGeo = await axios.get('https://maps.googleapis.com/maps/api/geocode/json', {
            params: { address: pickup, key: process.env.GOOGLE_MAPS_API }
        });

        const dropGeo = await axios.get('https://maps.googleapis.com/maps/api/geocode/json', {
            params: { address: dropoff, key: process.env.GOOGLE_MAPS_API }
        });

        if (!pickupGeo.data.results.length) {
            return await bot.sendMessage(msg.chat.id, '❌ Invalid pickup location.');
        }
        if (!dropGeo.data.results.length) {
            return await bot.sendMessage(msg.chat.id, '❌ Invalid drop location.');
        }

        const pickupLocation = pickupGeo.data.results[0].geometry.location;
        const dropLocation = dropGeo.data.results[0].geometry.location;

        // DISTANCE MATRIX
        const distanceRes = await axios.get('https://maps.googleapis.com/maps/api/distancematrix/json', {
            params: {
                origins: `${pickupLocation.lat},${pickupLocation.lng}`,
                destinations: `${dropLocation.lat},${dropLocation.lng}`,
                key: process.env.GOOGLE_MAPS_API
            }
        });

        const elements = distanceRes.data.rows[0]?.elements[0];
        if (!elements || elements.status === 'ZERO_RESULTS') {
            return await bot.sendMessage(msg.chat.id, '❌ No routes found between locations.');
        }

        const meters = elements.distance.value;
        const distance = (meters / 1000).toFixed(1);
        const farePerKm = 1.5;
        const fare = (distance * farePerKm).toFixed(2);

      // =========================
        // CREATE RIDE (TELEGRAM)
        // =========================
        const ride = await Ride.create({
            customerId: msg.chat.id,
            customerName: msg.from.first_name,
            pickup,
            dropoff,
            pickupLat: pickupLocation.lat,
            pickupLng: pickupLocation.lng,
            dropLat: dropLocation.lat,
            dropLng: dropLocation.lng,
            distance,
            fare,
            status: 'pending'
        });

        await bot.sendMessage(
            msg.chat.id,
            `✅ Ride request created\n\n📏 Distance: ${distance} KM\n\n💵 Estimated Fare: $${fare}\n\nSearching drivers...`
        );

        // FIND & DISPATCH TO DRIVERS
        const drivers = await Driver.find({ online: true, currentRide: false });
        if (drivers.length === 0) {
            return await bot.sendMessage(msg.chat.id, '❌ No drivers available.');
        }

        for (const driver of drivers) {
            await bot.sendMessage(
                driver.telegramId,
                `🚨 NEW RIDE\n\n👤 Customer: ${msg.from.first_name}\n\n📍 Pickup: ${pickup}\n🏁 Drop: ${dropoff}\n\n💵 Fare: $${fare}`,
                {
                    reply_markup: {
                        inline_keyboard: [[
                            { text: '✅ Accept Ride', callback_data: `accept_${ride._id}` }
                        ]]
                    }
                }
            );
        }
    } catch (err) {
        console.log('❌ ERROR:', err.message);
    }
});

// =========================
// ACCEPT RIDE CALLBACK
// =========================
bot.on('callback_query', async (query) => {
    try {
        const data = query.data;
        if (!data.startsWith('accept_')) return;

        const rideId = data.split('_')[1];
        const ride = await Ride.findById(rideId);

        if (!ride) {
            return await bot.answerCallbackQuery(query.id, { text: 'Ride not found ❌' });
        }
        if (ride.status === 'accepted') {
            return await bot.answerCallbackQuery(query.id, { text: 'Already accepted ❌' });
        }

        const driver = await Driver.findOne({ telegramId: query.from.id });
        if (!driver) {
            return await bot.answerCallbackQuery(query.id, { text: 'Driver not found ❌' });
        }

        // UPDATE RIDE
        ride.status = 'accepted';
        ride.driverId = query.from.id;
        ride.driverName = query.from.first_name;
        await ride.save();

        await bot.answerCallbackQuery(query.id, { text: 'Ride accepted 🚗' });

        const clientMessage = `🚗 Driver Assigned\n\n👨‍✈️ Driver: ${query.from.first_name}\n\n🚘 Vehicle: ${driver.carColor} ${driver.carMake} ${driver.carModel}\n\n🔢 Plate: ${driver.plateNumber}\n\n📞 Username: @${query.from.username || 'N/A'}`;

        // CUSTOMER DISPATCH NOTIFICATION
        if (String(ride.customerId).startsWith('1') && String(ride.customerId).length > 9) {
            await sendWhatsAppMessage(ride.customerId, clientMessage);
        } else {
            await bot.sendMessage(ride.customerId, clientMessage);
        }

        // UPDATE INLINE DISPATCH PANEL FOR DRIVERS
        await bot.editMessageText(
            `✅ Ride Accepted by ${query.from.first_name}`,
            {
                chat_id: query.message.chat.id,
                message_id: query.message.message_id
            }
        );
    } catch (err) {
        console.log('❌ CALLBACK ERROR:', err.message);
    }
});

// =========================
// API ROUTES
// =========================
app.get('/drivers', async (req, res) => {
    try {
        const drivers = await Driver.find();
        res.json(drivers);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/rides', async (req, res) => {
    try {
        const rides = await Ride.find().sort({ createdAt: -1 });
        res.json(rides);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// =========================
// WHATSAPP WEBHOOK INTERFACES
// =========================
app.get('/webhook', (req, res) => {
    const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode && token === verifyToken) {
        return res.status(200).send(challenge);
    }
    res.sendStatus(403);
});

app.post('/webhook', async (req, res) => {
    try {
        const entry = req.body.entry?.[0];
        const changes = entry?.changes?.[0];
        const message = changes?.value?.messages?.[0];

        if (!message?.text?.body) {
            return res.sendStatus(200);
        }

        const from = message.from;
        const text = message.text.body;
        console.log('WHATSAPP INBOUND:', text);

        if (!text.includes('Pickup')) {
            await sendWhatsAppMessage(
                from,
                `🚖 Welcome To A1 Oakville Taxi\n\nFormat:\n\nPickup: Address\nDrop: Address`
            );
            return res.sendStatus(200);
        }

        const pickupMatch = text.match(/Pickup:\s*(.*)/i);
        const dropMatch = text.match(/Drop:\s*(.*)/i);

        if (!pickupMatch || !dropMatch) {
            await sendWhatsAppMessage(from, '❌ Invalid booking format.');
            return res.sendStatus(200);
        }

        const pickup = pickupMatch[1].trim();
        const dropoff = dropMatch[1].trim();

        const pickupGeo = await axios.get('https://maps.googleapis.com/maps/api/geocode/json', {
            params: { address: pickup, key: process.env.GOOGLE_MAPS_API }
        });

        const dropGeo = await axios.get('https://maps.googleapis.com/maps/api/geocode/json', {
            params: { address: dropoff, key: process.env.GOOGLE_MAPS_API }
        });

        if (!pickupGeo.data.results.length || !dropGeo.data.results.length) {
            await sendWhatsAppMessage(from, '❌ Geocoding accuracy failure on addresses.');
            return res.sendStatus(200);
        }

        const pickupLocation = pickupGeo.data.results[0].geometry.location;
        const dropLocation = dropGeo.data.results[0].geometry.location;

        const distanceRes = await axios.get('https://maps.googleapis.com/maps/api/distancematrix/json', {
            params: {
                origins: `${pickupLocation.lat},${pickupLocation.lng}`,
                destinations: `${dropLocation.lat},${dropLocation.lng}`,
                key: process.env.GOOGLE_MAPS_API
            }
        });

        const elements = distanceRes.data.rows[0]?.elements[0];
        if (!elements || elements.status === 'ZERO_RESULTS') {
            await sendWhatsAppMessage(from, '❌ Route calculation profile could not be completed.');
            return res.sendStatus(200);
        }

        const meters = elements.distance.value;
        const distance = (meters / 1000).toFixed(1);
        const farePerKm = Number(process.env.FARE_PER_KM || 3);
        const baseFare = 5;
        const fare = (baseFare + (distance * farePerKm)).toFixed(2);

        // =========================
        // CREATE RIDE (WHATSAPP)
        // =========================
        const ride = await Ride.create({
            customerId: from,
            customerName: 'WhatsApp Customer',
            pickup,
            dropoff,
            pickupLat: pickupLocation.lat,
            pickupLng: pickupLocation.lng,
            dropLat: dropLocation.lat,
            dropLng: dropLocation.lng,
            distance,
            fare,
            status: 'pending'
        });

        await sendWhatsAppMessage(
            from,
            `✅ Ride Request Created\n\n📏 Distance: ${distance} KM\n\n💵 Estimated Fare: $${fare}\n\nSearching nearby drivers...`
        );

        const drivers = await Driver.find({ online: true, currentRide: false });
        for (const driver of drivers) {
            await bot.sendMessage(
                driver.telegramId,
                `🚨 NEW WHATSAPP RIDE\n\n📍 Pickup: ${pickup}\n🏁 Drop: ${dropoff}\n\n📏 Distance: ${distance} KM\n💵 Fare: $${fare}`,
                {
                    reply_markup: {
                        inline_keyboard: [[
                            { text: '✅ Accept Ride', callback_data: `accept_${ride._id}` }
                        ]]
                    }
                }
            );
        }

        res.sendStatus(200);
    } catch (err) {
        console.log(err);
        res.sendStatus(500);
    }
});

// =========================
// SERVICE UTILS
// =========================
async function sendWhatsAppMessage(to, text) {
    try {
        await axios.post(
            `https://graph.facebook.com/v22.0/${process.env.WHATSAPP_PHONE_ID}/messages`,
            {
                messaging_product: 'whatsapp',
                to,
                type: 'text',
                text: { body: text }
            },
            {
                headers: {
                    Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
                    'Content-Type': 'application/json'
                }
            }
        );
    } catch (err) {
        console.log('WHATSAPP SEND ERROR:', err.response?.data || err.message);
    }
}

// =========================
// START SERVER
// =========================
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`✅ Server Core operational on system port ${PORT}`);
});