--[[
	BotMusic - Server Script
	Place this Script inside ServerScriptService in Roblox Studio.
	Make sure "Allow HTTP Requests" is ENABLED in Game Settings > Security!
]]

local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

-- TODO: Replace with your public server URL (e.g. https://your-domain.com or ngrok/tunnel URL)
local API_URL = "https://kangban.grandzero.space/api/roblox/songs"
local WEBHOOK_SECRET = "" -- Must match ROBLOX_WEBHOOK_SECRET in .env if set
local REFRESH_INTERVAL_SEC = 30

local remotesFolder = ReplicatedStorage:FindFirstChild("BotMusicRemotes")
if not remotesFolder then
	remotesFolder = Instance.new("Folder")
	remotesFolder.Name = "BotMusicRemotes"
	remotesFolder.Parent = ReplicatedStorage
end

local getSongsRemote = remotesFolder:FindFirstChild("GetSongs")
if not getSongsRemote then
	getSongsRemote = Instance.new("RemoteFunction")
	getSongsRemote.Name = "GetSongs"
	getSongsRemote.Parent = remotesFolder
end

local refreshSongsRemote = remotesFolder:FindFirstChild("RefreshSongs")
if not refreshSongsRemote then
	refreshSongsRemote = Instance.new("RemoteFunction")
	refreshSongsRemote.Name = "RefreshSongs"
	refreshSongsRemote.Parent = remotesFolder
end

local songsUpdatedEvent = remotesFolder:FindFirstChild("SongsUpdated")
if not songsUpdatedEvent then
	songsUpdatedEvent = Instance.new("RemoteEvent")
	songsUpdatedEvent.Name = "SongsUpdated"
	songsUpdatedEvent.Parent = remotesFolder
end

local cachedSongs = {}
local lastFetchOk = false

local function fetchSongsFromWeb()
	local headers = {
		["Accept"] = "application/json",
	}
	if WEBHOOK_SECRET ~= "" then
		headers["x-roblox-secret"] = WEBHOOK_SECRET
	end

	local success, response = pcall(function()
		return HttpService:RequestAsync({
			Url = API_URL,
			Method = "GET",
			Headers = headers,
		})
	end)

	if not success then
		warn("[BotMusic] HTTP Request failed:", response)
		lastFetchOk = false
		return cachedSongs
	end

	if not response.Success then
		warn("[BotMusic] API returned error:", response.StatusCode, response.StatusMessage)
		lastFetchOk = false
		return cachedSongs
	end

	local okDecode, decoded = pcall(function()
		return HttpService:JSONDecode(response.Body)
	end)

	if okDecode and type(decoded) == "table" and decoded.ok and type(decoded.songs) == "table" then
		cachedSongs = decoded.songs
		lastFetchOk = true
		songsUpdatedEvent:FireAllClients(cachedSongs)
	else
		warn("[BotMusic] Failed to decode JSON response")
		lastFetchOk = false
	end

	return cachedSongs
end

getSongsRemote.OnServerInvoke = function(_player)
	if #cachedSongs == 0 then
		fetchSongsFromWeb()
	end
	return cachedSongs
end

refreshSongsRemote.OnServerInvoke = function(_player)
	return fetchSongsFromWeb()
end

-- Initial fetch and periodic sync
task.spawn(function()
	fetchSongsFromWeb()
	while true do
		task.wait(REFRESH_INTERVAL_SEC)
		fetchSongsFromWeb()
	end
end)
