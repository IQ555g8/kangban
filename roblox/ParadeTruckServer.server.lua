--[[
	BotMusic - Parade Sound Truck & Player Data Server
	Place this Script inside ServerScriptService in Roblox Studio.
	Features:
	- Starter truck model ("starter_truck") granted to every player
	- Inventory check before spawning any truck model
	- Custom model support via ReplicatedStorage.TruckModels.<modelId>
	- Per-player save (ownedModels, equippedModel, mixer) via DataStore + Web API
]]

local DataStoreService = game:GetService("DataStoreService")
local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Workspace = game:GetService("Workspace")

-- TODO: Match your server URL & secret from MusicServer.server.lua
local BASE_API_URL = "https://kangban.grandzero.space"
local WEBHOOK_SECRET = ""

local playerStore = nil
pcall(function()
	playerStore = DataStoreService:GetDataStore("BotMusicPlayerData_v1")
end)

-- Truck Catalog (starter_truck is free for everyone)
local TRUCK_CATALOG = {
	{
		id = "starter_truck",
		name = "รถแห่เริ่มต้น (Starter)",
		description = "รถแห่มาตรฐานสำหรับผู้เล่นทุกคน",
		cabColor = Color3.fromRGB(239, 68, 68),
		neonColor = Color3.fromRGB(56, 189, 248),
		barColor = Color3.fromRGB(250, 204, 21),
		isStarter = true,
	},
	{
		id = "neon_festival_truck",
		name = "รถแห่นีออนเฟสติวัล",
		description = "รถแห่ไฟนีออนม่วง-ชมพู สายปาร์ตี้",
		cabColor = Color3.fromRGB(147, 51, 234),
		neonColor = Color3.fromRGB(236, 72, 153),
		barColor = Color3.fromRGB(34, 211, 238),
		isStarter = false,
	},
	{
		id = "vip_gold_truck",
		name = "รถแห่ทองคำ VIP",
		description = "รถแห่สีทองพรีเมียม",
		cabColor = Color3.fromRGB(234, 179, 8),
		neonColor = Color3.fromRGB(253, 224, 71),
		barColor = Color3.fromRGB(255, 255, 255),
		isStarter = false,
	},
}

local function getCatalogEntry(modelId)
	for _, entry in ipairs(TRUCK_CATALOG) do
		if entry.id == modelId then
			return entry
		end
	end
	return TRUCK_CATALOG[1]
end

local function rgbArrayToColor3(arr, fallback)
	if type(arr) == "table" and #arr >= 3 then
		return Color3.fromRGB(tonumber(arr[1]) or 255, tonumber(arr[2]) or 255, tonumber(arr[3]) or 255)
	end
	return fallback
end

local function fetchTruckCatalogFromWeb()
	local headers = { ["Accept"] = "application/json" }
	if WEBHOOK_SECRET ~= "" then
		headers["x-roblox-secret"] = WEBHOOK_SECRET
	end
	local ok, res = pcall(function()
		return HttpService:RequestAsync({
			Url = BASE_API_URL .. "/api/roblox/trucks",
			Method = "GET",
			Headers = headers,
		})
	end)
	if ok and res and res.Success then
		local okDec, decoded = pcall(function()
			return HttpService:JSONDecode(res.Body)
		end)
		if okDec and type(decoded) == "table" and decoded.ok and type(decoded.trucks) == "table" and #decoded.trucks > 0 then
			local nextCatalog = {}
			for _, t in ipairs(decoded.trucks) do
				table.insert(nextCatalog, {
					id = tostring(t.id),
					name = tostring(t.name or t.id),
					description = tostring(t.description or ""),
					modelFile = tostring(t.modelFile or t.id),
					cabColor = rgbArrayToColor3(t.cabRgb, Color3.fromRGB(239, 68, 68)),
					neonColor = rgbArrayToColor3(t.neonRgb, Color3.fromRGB(56, 189, 248)),
					barColor = rgbArrayToColor3(t.barRgb, Color3.fromRGB(250, 204, 21)),
					isStarter = t.isStarter == true,
				})
			end
			TRUCK_CATALOG = nextCatalog
		end
	end
end

task.spawn(function()
	fetchTruckCatalogFromWeb()
	while true do
		task.wait(30)
		fetchTruckCatalogFromWeb()
	end
end)

local remotesFolder = ReplicatedStorage:FindFirstChild("BotMusicRemotes")
if not remotesFolder then
	remotesFolder = Instance.new("Folder")
	remotesFolder.Name = "BotMusicRemotes"
	remotesFolder.Parent = ReplicatedStorage
end

local function ensureRemote(className, name)
	local existing = remotesFolder:FindFirstChild(name)
	if existing then
		return existing
	end
	local inst = Instance.new(className)
	inst.Name = name
	inst.Parent = remotesFolder
	return inst
end

local spawnTruckRemote = ensureRemote("RemoteFunction", "SpawnParadeTruck")
local despawnTruckRemote = ensureRemote("RemoteFunction", "DespawnParadeTruck")
local controlTruckMusicRemote = ensureRemote("RemoteEvent", "ControlTruckMusic")
local getPlayerProfileRemote = ensureRemote("RemoteFunction", "GetPlayerProfile")
local getTruckCatalogRemote = ensureRemote("RemoteFunction", "GetTruckCatalog")
local equipTruckModelRemote = ensureRemote("RemoteFunction", "EquipTruckModel")
local savePlayerMixerRemote = ensureRemote("RemoteEvent", "SavePlayerMixer")

local playerProfiles = {} -- [userId] = { ownedModels, equippedModel, mixer }
local playerTrucks = {} -- [userId] = { model, sound, eq, reverb, seat }

local function defaultProfile()
	return {
		ownedModels = { "starter_truck" },
		equippedModel = "starter_truck",
		mixer = {
			volume = 0.5,
			playbackSpeed = 1.0,
			lowGain = 0,
			midGain = 0,
			highGain = 0,
			reverbEnabled = false,
		},
	}
end

local function ensureStarterModel(profile)
	if type(profile.ownedModels) ~= "table" then
		profile.ownedModels = { "starter_truck" }
	end
	if not table.find(profile.ownedModels, "starter_truck") then
		table.insert(profile.ownedModels, 1, "starter_truck")
	end
	if not profile.equippedModel or not table.find(profile.ownedModels, profile.equippedModel) then
		profile.equippedModel = "starter_truck"
	end
	if type(profile.mixer) ~= "table" then
		profile.mixer = defaultProfile().mixer
	end
	return profile
end

local function loadPlayerProfile(player)
	local profile = defaultProfile()

	-- 1. Try Web API first
	local okWeb, res = pcall(function()
		local headers = { ["Accept"] = "application/json" }
		if WEBHOOK_SECRET ~= "" then
			headers["x-roblox-secret"] = WEBHOOK_SECRET
		end
		return HttpService:RequestAsync({
			Url = string.format("%s/api/roblox/player/%d?username=%s", BASE_API_URL, player.UserId, HttpService:UrlEncode(player.Name)),
			Method = "GET",
			Headers = headers,
		})
	end)

	local loadedFromWeb = false
	if okWeb and res and res.Success then
		local okJson, decoded = pcall(function()
			return HttpService:JSONDecode(res.Body)
		end)
		if okJson and type(decoded) == "table" and decoded.ok and type(decoded.profile) == "table" then
			profile = decoded.profile
			loadedFromWeb = true
		end
	end

	-- 2. Fallback to DataStoreService if web wasn't reachable
	if not loadedFromWeb and playerStore then
		local okDs, dsData = pcall(function()
			return playerStore:GetAsync("player_" .. tostring(player.UserId))
		end)
		if okDs and type(dsData) == "table" then
			profile = dsData
		end
	end

	profile = ensureStarterModel(profile)
	playerProfiles[player.UserId] = profile
	return profile
end

local function persistPlayerProfile(player)
	local profile = playerProfiles[player.UserId]
	if not profile then return end
	profile = ensureStarterModel(profile)

	-- Save to DataStoreService
	if playerStore then
		pcall(function()
			playerStore:SetAsync("player_" .. tostring(player.UserId), profile)
		end)
	end

	-- Save to Web API
	pcall(function()
		local headers = { ["Content-Type"] = "application/json" }
		if WEBHOOK_SECRET ~= "" then
			headers["x-roblox-secret"] = WEBHOOK_SECRET
		end
		HttpService:RequestAsync({
			Url = string.format("%s/api/roblox/player/%d", BASE_API_URL, player.UserId),
			Method = "POST",
			Headers = headers,
			Body = HttpService:JSONEncode({
				username = player.Name,
				ownedModels = profile.ownedModels,
				equippedModel = profile.equippedModel,
				mixer = profile.mixer,
			}),
		})
	end)
end

local function weldParts(partA, partB)
	local weld = Instance.new("WeldConstraint")
	weld.Part0 = partA
	weld.Part1 = partB
	weld.Parent = partA
	return weld
end

local function createPart(props, parent)
	local p = Instance.new("Part")
	p.TopSurface = Enum.SurfaceType.Smooth
	p.BottomSurface = Enum.SurfaceType.Smooth
	for k, v in pairs(props) do
		p[k] = v
	end
	p.Parent = parent
	return p
end

local function despawnPlayerTruck(player)
	local entry = playerTrucks[player.UserId]
	if entry then
		if entry.model and entry.model.Parent then
			entry.model:Destroy()
		end
		playerTrucks[player.UserId] = nil
	end
end

local function attachSoundToPart(targetPart, mixer)
	local sound = Instance.new("Sound")
	sound.Name = "TruckSound"
	sound.Volume = (mixer and mixer.volume) or 0.5
	sound.PlaybackSpeed = (mixer and mixer.playbackSpeed) or 1.0
	sound.RollOffMode = Enum.RollOffMode.InverseTapered
	sound.RollOffMinDistance = 18
	sound.RollOffMaxDistance = 260
	sound.Parent = targetPart

	local eq = Instance.new("EqualizerSoundEffect")
	eq.LowGain = (mixer and mixer.lowGain) or 0
	eq.MidGain = (mixer and mixer.midGain) or 0
	eq.HighGain = (mixer and mixer.highGain) or 0
	eq.Enabled = true
	eq.Parent = sound

	local reverb = Instance.new("ReverbSoundEffect")
	reverb.DryLevel = 0
	reverb.WetLevel = -20
	reverb.DecayTime = 1.5
	reverb.Enabled = (mixer and mixer.reverbEnabled) == true
	reverb.Parent = sound

	return sound, eq, reverb
end

local function buildParadeTruck(player, spawnCFrame, modelId, mixer)
	-- Check if developer placed a custom model in ReplicatedStorage.TruckModels.<modelId>
	local customFolder = ReplicatedStorage:FindFirstChild("TruckModels")
	local customTemplate = customFolder and customFolder:FindFirstChild(modelId)
	if customTemplate and customTemplate:IsA("Model") then
		local model = customTemplate:Clone()
		model.Name = "ParadeTruck_" .. player.Name
		if model.PrimaryPart then
			model:PivotTo(spawnCFrame)
		end
		local anchorPart = model:FindFirstChild("SpeakerTower", true) or model.PrimaryPart or model:FindFirstChildWhichIsA("BasePart", true)
		local sound, eq, reverb = attachSoundToPart(anchorPart, mixer)
		model.Parent = Workspace
		return {
			model = model,
			sound = sound,
			eq = eq,
			reverb = reverb,
			seat = model:FindFirstChildWhichIsA("VehicleSeat", true),
		}
	end

	local style = getCatalogEntry(modelId)
	local model = Instance.new("Model")
	model.Name = "ParadeTruck_" .. player.Name

	local chassis = createPart({
		Name = "Chassis",
		Size = Vector3.new(8, 1, 18),
		CFrame = spawnCFrame,
		Color = Color3.fromRGB(30, 41, 59),
		Material = Enum.Material.Metal,
	}, model)
	model.PrimaryPart = chassis

	local cab = createPart({
		Name = "Cab",
		Size = Vector3.new(7.6, 5.2, 5.5),
		CFrame = spawnCFrame * CFrame.new(0, 3.1, -5.8),
		Color = style.cabColor,
		Material = Enum.Material.SmoothPlastic,
	}, model)
	weldParts(chassis, cab)

	local windshield = createPart({
		Name = "Windshield",
		Size = Vector3.new(6.8, 2.4, 0.3),
		CFrame = spawnCFrame * CFrame.new(0, 4.0, -8.5),
		Color = Color3.fromRGB(147, 197, 253),
		Material = Enum.Material.Glass,
		Transparency = 0.35,
	}, model)
	weldParts(chassis, windshield)

	local seat = Instance.new("VehicleSeat")
	seat.Name = "DriverSeat"
	seat.Size = Vector3.new(2.4, 1, 2.4)
	seat.CFrame = spawnCFrame * CFrame.new(-1.8, 1.3, -5.8)
	seat.MaxSpeed = 65
	seat.Torque = 18
	seat.TurnSpeed = 1.6
	seat.HeadsUpDisplay = true
	seat.Color = Color3.fromRGB(15, 23, 42)
	seat.Parent = model
	weldParts(chassis, seat)

	local bed = createPart({
		Name = "StageBed",
		Size = Vector3.new(8.2, 0.8, 11.5),
		CFrame = spawnCFrame * CFrame.new(0, 0.9, 3.0),
		Color = Color3.fromRGB(15, 23, 42),
		Material = Enum.Material.DiamondPlate,
	}, model)
	weldParts(chassis, bed)

	local speakerTower = createPart({
		Name = "SpeakerTower",
		Size = Vector3.new(7.4, 6.2, 3.2),
		CFrame = spawnCFrame * CFrame.new(0, 4.4, 2.2),
		Color = Color3.fromRGB(17, 24, 39),
		Material = Enum.Material.Metal,
	}, model)
	weldParts(chassis, speakerTower)

	for _, xOffset in ipairs({ -2.2, 0, 2.2 }) do
		for _, yOffset in ipairs({ 3.0, 5.6 }) do
			local cone = createPart({
				Name = "SpeakerCone",
				Shape = Enum.PartType.Cylinder,
				Size = Vector3.new(0.4, 1.9, 1.9),
				CFrame = spawnCFrame * CFrame.new(xOffset, yOffset, 3.85) * CFrame.Angles(0, math.rad(90), 0),
				Color = style.neonColor,
				Material = Enum.Material.Neon,
				CanCollide = false,
			}, model)
			weldParts(chassis, cone)
		end
	end

	local roofBar = createPart({
		Name = "NeonRoofBar",
		Size = Vector3.new(7.8, 0.5, 0.8),
		CFrame = spawnCFrame * CFrame.new(0, 7.8, 2.2),
		Color = style.barColor,
		Material = Enum.Material.Neon,
		CanCollide = false,
	}, model)
	weldParts(chassis, roofBar)

	local signBoard = createPart({
		Name = "SignBoard",
		Size = Vector3.new(7.2, 1.4, 0.4),
		CFrame = spawnCFrame * CFrame.new(0, 6.5, -5.8),
		Color = Color3.fromRGB(15, 23, 42),
		Material = Enum.Material.SmoothPlastic,
		CanCollide = false,
	}, model)
	weldParts(chassis, signBoard)

	local gui = Instance.new("SurfaceGui")
	gui.Face = Enum.NormalId.Front
	gui.Parent = signBoard
	local label = Instance.new("TextLabel")
	label.Size = UDim2.fromScale(1, 1)
	label.BackgroundTransparency = 1
	label.Text = "🚚 " .. player.DisplayName
	label.TextColor3 = style.neonColor
	label.Font = Enum.Font.GothamBold
	label.TextScaled = true
	label.Parent = gui

	local sound, eq, reverb = attachSoundToPart(speakerTower, mixer)

	local wheelOffsets = {
		{ name = "FL", pos = Vector3.new(-4.5, -1.0, -5.5), isFront = true, isLeft = true },
		{ name = "FR", pos = Vector3.new(4.5, -1.0, -5.5), isFront = true, isLeft = false },
		{ name = "RL", pos = Vector3.new(-4.5, -1.0, 5.5), isFront = false, isLeft = true },
		{ name = "RR", pos = Vector3.new(4.5, -1.0, 5.5), isFront = false, isLeft = false },
	}

	local rearHinges = {}
	local frontHinges = {}

	for _, w in ipairs(wheelOffsets) do
		local wheel = createPart({
			Name = "Wheel_" .. w.name,
			Shape = Enum.PartType.Cylinder,
			Size = Vector3.new(1.4, 3.0, 3.0),
			CFrame = spawnCFrame * CFrame.new(w.pos),
			Color = Color3.fromRGB(20, 20, 24),
			Material = Enum.Material.Rubber,
			CustomPhysicalProperties = PhysicalProperties.new(1.2, 1.5, 0.1, 1, 1),
		}, model)

		local attChassis = Instance.new("Attachment")
		attChassis.Position = w.pos
		attChassis.Axis = Vector3.new(1, 0, 0)
		attChassis.Parent = chassis

		local attWheel = Instance.new("Attachment")
		attWheel.Axis = Vector3.new(1, 0, 0)
		attWheel.Parent = wheel

		local hinge = Instance.new("HingeConstraint")
		hinge.Attachment0 = attChassis
		hinge.Attachment1 = attWheel
		hinge.ActuatorType = Enum.ActuatorType.Motor
		hinge.MotorMaxTorque = 15000
		hinge.AngularVelocity = 0
		hinge.Parent = chassis

		if w.isFront then
			table.insert(frontHinges, { hinge = hinge, isLeft = w.isLeft })
		else
			table.insert(rearHinges, { hinge = hinge, isLeft = w.isLeft })
		end
	end

	local function updateDrive()
		local speed = seat.ThrottleFloat * 24
		local steer = seat.SteerFloat * 8
		for _, item in ipairs(rearHinges) do
			item.hinge.AngularVelocity = speed
		end
		for _, item in ipairs(frontHinges) do
			local steerOffset = item.isLeft and -steer or steer
			item.hinge.AngularVelocity = speed + steerOffset
		end
	end

	seat:GetPropertyChangedSignal("ThrottleFloat"):Connect(updateDrive)
	seat:GetPropertyChangedSignal("SteerFloat"):Connect(updateDrive)

	model.Parent = Workspace

	return {
		model = model,
		sound = sound,
		eq = eq,
		reverb = reverb,
		seat = seat,
	}
end

getPlayerProfileRemote.OnServerInvoke = function(player)
	return playerProfiles[player.UserId] or loadPlayerProfile(player)
end

getTruckCatalogRemote.OnServerInvoke = function(_player)
	local out = {}
	for _, entry in ipairs(TRUCK_CATALOG) do
		table.insert(out, {
			id = entry.id,
			name = entry.name,
			description = entry.description,
			isStarter = entry.isStarter,
		})
	end
	return out
end

equipTruckModelRemote.OnServerInvoke = function(player, modelId)
	local profile = playerProfiles[player.UserId] or loadPlayerProfile(player)
	modelId = tostring(modelId or "")
	if not table.find(profile.ownedModels, modelId) then
		return { ok = false, error = "คุณยังไม่มีโมเดลรถแห่นี้ในตัว" }
	end
	profile.equippedModel = modelId
	persistPlayerProfile(player)
	return { ok = true, profile = profile }
end

spawnTruckRemote.OnServerInvoke = function(player, requestedModelId)
	local profile = playerProfiles[player.UserId] or loadPlayerProfile(player)
	local modelId = tostring(requestedModelId or profile.equippedModel or "starter_truck")

	-- Verify player owns this model
	if not table.find(profile.ownedModels, modelId) then
		return {
			ok = false,
			error = "คุณยังไม่มีโมเดลรถแห่นี้ในตัว (" .. modelId .. ")",
		}
	end

	profile.equippedModel = modelId
	despawnPlayerTruck(player)

	local character = player.Character
	local root = character and character:FindFirstChild("HumanoidRootPart")
	local spawnCFrame = CFrame.new(0, 8, 0)
	if root then
		spawnCFrame = root.CFrame * CFrame.new(0, 4, -18)
	end

	local truck = buildParadeTruck(player, spawnCFrame, modelId, profile.mixer)
	playerTrucks[player.UserId] = truck

	return {
		ok = true,
		truckName = truck.model.Name,
		modelId = modelId,
		sound = truck.sound,
	}
end

despawnTruckRemote.OnServerInvoke = function(player)
	despawnPlayerTruck(player)
	return { ok = true }
end

savePlayerMixerRemote.OnServerEvent:Connect(function(player, mixerPayload)
	local profile = playerProfiles[player.UserId] or loadPlayerProfile(player)
	if type(mixerPayload) ~= "table" then return end
	if type(mixerPayload.volume) == "number" then
		profile.mixer.volume = math.clamp(mixerPayload.volume, 0, 2)
	end
	if type(mixerPayload.playbackSpeed) == "number" then
		profile.mixer.playbackSpeed = math.clamp(mixerPayload.playbackSpeed, 0.5, 2.0)
	end
	if type(mixerPayload.lowGain) == "number" then
		profile.mixer.lowGain = math.clamp(mixerPayload.lowGain, -20, 10)
	end
	if type(mixerPayload.midGain) == "number" then
		profile.mixer.midGain = math.clamp(mixerPayload.midGain, -20, 10)
	end
	if type(mixerPayload.highGain) == "number" then
		profile.mixer.highGain = math.clamp(mixerPayload.highGain, -20, 10)
	end
	if type(mixerPayload.reverbEnabled) == "boolean" then
		profile.mixer.reverbEnabled = mixerPayload.reverbEnabled
	end
	persistPlayerProfile(player)
end)

controlTruckMusicRemote.OnServerEvent:Connect(function(player, action, payload)
	local entry = playerTrucks[player.UserId]
	if not entry or not entry.sound then
		return
	end

	payload = type(payload) == "table" and payload or {}

	if action == "play" then
		local assetId = tostring(payload.assetId or "")
		if assetId ~= "" then
			entry.sound:Stop()
			entry.sound.SoundId = "rbxassetid://" .. assetId
			entry.sound.TimePosition = 0
			entry.sound:Play()
		end
	elseif action == "pause" then
		if entry.sound.IsPlaying then
			entry.sound:Pause()
		end
	elseif action == "resume" then
		entry.sound:Resume()
	elseif action == "stop" then
		entry.sound:Stop()
	elseif action == "loop" then
		entry.sound.Looped = payload.looped == true
	elseif action == "mixer" then
		if type(payload.volume) == "number" then
			entry.sound.Volume = math.clamp(payload.volume, 0, 2)
		end
		if type(payload.playbackSpeed) == "number" then
			entry.sound.PlaybackSpeed = math.clamp(payload.playbackSpeed, 0.5, 2.0)
		end
		if type(payload.lowGain) == "number" then
			entry.eq.LowGain = math.clamp(payload.lowGain, -20, 10)
		end
		if type(payload.midGain) == "number" then
			entry.eq.MidGain = math.clamp(payload.midGain, -20, 10)
		end
		if type(payload.highGain) == "number" then
			entry.eq.HighGain = math.clamp(payload.highGain, -20, 10)
		end
		if type(payload.reverbEnabled) == "boolean" then
			entry.reverb.Enabled = payload.reverbEnabled
		end
	end
end)

Players.PlayerAdded:Connect(function(player)
	loadPlayerProfile(player)
end)

Players.PlayerRemoving:Connect(function(player)
	persistPlayerProfile(player)
	despawnPlayerTruck(player)
end)
