# Profile API

Accepts a name, calls Genderize, Agify, and Nationalize APIs, stores the result in MongoDB, and exposes endpoints to manage profiles.

## Endpoints

### POST /api/profiles
Create a new profile.
```json
{ "name": "ella" }
```
Returns 201 on creation, 200 if profile already exists.

### GET /api/profiles
Get all profiles. Supports optional filters:
```
/api/profiles?gender=male&country_id=NG&age_group=adult
```

### GET /api/profiles/:id
Get a single profile by ID.

### DELETE /api/profiles/:id
Delete a profile. Returns 204 on success.

## Running locally

Create a `.env` file:
```
MONGODB_URI=your_mongodb_connection_string
```

Then:
```bash
npm install
npm start
```

## Deploy (Vercel)

Set `MONGODB_URI` as an environment variable in your Vercel project settings, then:
```bash
vercel
```
