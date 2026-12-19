--[[
	BotMusic - Client Music Player, Mixer, dB Meter & Parade Truck Garage UI
	Place this LocalScript inside StarterPlayer > StarterPlayerScripts in Roblox Studio.
]]

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local SoundService = game:GetService("SoundService")
local UserInputService = game:GetService("UserInputService")
local Workspace = game:GetService("Workspace")

local player = Players.LocalPlayer
local playerGui = player:WaitForChild("PlayerGui")

local remotesFolder = ReplicatedStorage:WaitForChild("BotMusicRemotes")
local getSongsRemote = remotesFolder:WaitForChild("GetSongs")
local refreshSongsRemote = remotesFolder:WaitForChild("RefreshSongs")
local songsUpdatedEvent = remotesFolder:WaitForChild("SongsUpdated")
local spawnTruckRemote = remotesFolder:FindFirstChild("SpawnParadeTruck")
local despawnTruckRemote = remotesFolder:FindFirstChild("DespawnParadeTruck")
local controlTruckMusicRemote = remotesFolder:FindFirstChild("ControlTruckMusic")
local getPlayerProfileRemote = remotesFolder:FindFirstChild("GetPlayerProfile")
local getTruckCatalogRemote = remotesFolder:FindFirstChild("GetTruckCatalog")
local equipTruckModelRemote = remotesFolder:FindFirstChild("EquipTruckModel")
local savePlayerMixerRemote = remotesFolder:FindFirstChild("SavePlayerMixer")

-- Personal Audio objects
local musicSound = Instance.new("Sound")
musicSound.Name = "BotMusicPlayerSound"
musicSound.Volume = 0.5
musicSound.PlaybackSpeed = 1
musicSound.Looped = false
musicSound.Parent = SoundService

local eqEffect = Instance.new("EqualizerSoundEffect")
eqEffect.LowGain = 0
eqEffect.MidGain = 0
eqEffect.HighGain = 0
eqEffect.Enabled = true
eqEffect.Parent = musicSound

local reverbEffect = Instance.new("ReverbSoundEffect")
reverbEffect.DryLevel = 0
reverbEffect.WetLevel = -20
reverbEffect.DecayTime = 1.5
reverbEffect.Enabled = false
reverbEffect.Parent = musicSound

-- State
local allSongs = {}
local currentSong = nil
local hasTruck = false
local useTruckAudio = false
local truckCatalog = {}
local playerProfile = {
	ownedModels = { "starter_truck" },
	equippedModel = "starter_truck",
	mixer = { volume = 0.5, playbackSpeed = 1, lowGain = 0, midGain = 0, highGain = 0, reverbEnabled = false },
}
local peakDb = 0
local lastPeakTime = 0
local saveMixerThread = nil

local function create(className, props, parent)
	local inst = Instance.new(className)
	for k, v in pairs(props or {}) do
		inst[k] = v
	end
	if parent then
		inst.Parent = parent
	end
	return inst
end

local function addCorner(parent, radius)
	return create("UICorner", { CornerRadius = UDim.new(0, radius or 10) }, parent)
end

local function formatTime(sec)
	sec = math.floor(tonumber(sec) or 0)
	local m = math.floor(sec / 60)
	local s = sec % 60
	return string.format("%d:%02d", m, s)
end

local function hasOwnedModel(modelId)
	for _, id in ipairs(playerProfile.ownedModels or {}) do
		if id == modelId then
			return true
		end
	end
	return false
end

-- Build ScreenGui
local screenGui = create("ScreenGui", {
	Name = "BotMusicGui",
	ResetOnSpawn = false,
	ZIndexBehavior = Enum.ZIndexBehavior.Sibling,
}, playerGui)

-- Floating "ปุ่มเปิดเพลง"
local openMusicBtn = create("TextButton", {
	Name = "OpenMusicButton",
	Size = UDim2.fromOffset(142, 44),
	Position = UDim2.new(0, 18, 1, -64),
	BackgroundColor3 = Color3.fromRGB(17, 24, 39),
	TextColor3 = Color3.fromRGB(248, 250, 252),
	Font = Enum.Font.GothamBold,
	TextSize = 15,
	Text = "🎵 เปิดเพลง",
	AutoButtonColor = true,
}, screenGui)
addCorner(openMusicBtn, 12)
create("UIStroke", { Color = Color3.fromRGB(56, 189, 248), Thickness = 1.5 }, openMusicBtn)

-- Floating "🚚 รถแห่ (Garage)" Button
local openGarageBtn = create("TextButton", {
	Name = "OpenGarageButton",
	Size = UDim2.fromOffset(148, 44),
	Position = UDim2.new(0, 168, 1, -64),
	BackgroundColor3 = Color3.fromRGB(17, 24, 39),
	TextColor3 = Color3.fromRGB(250, 204, 21),
	Font = Enum.Font.GothamBold,
	TextSize = 15,
	Text = "🚚 รถแห่",
	AutoButtonColor = true,
}, screenGui)
addCorner(openGarageBtn, 12)
create("UIStroke", { Color = Color3.fromRGB(250, 204, 21), Thickness = 1.5 }, openGarageBtn)

-- ==========================================
-- MAIN MUSIC PANEL + dB METER
-- ==========================================
local mainFrame = create("Frame", {
	Name = "MusicPanel",
	Size = UDim2.fromOffset(430, 520),
	Position = UDim2.new(0, 18, 1, -596),
	BackgroundColor3 = Color3.fromRGB(15, 23, 42),
	Visible = false,
}, screenGui)
addCorner(mainFrame, 14)
create("UIStroke", { Color = Color3.fromRGB(51, 65, 85), Thickness = 1.5 }, mainFrame)

local header = create("Frame", {
	Size = UDim2.new(1, 0, 0, 48),
	BackgroundColor3 = Color3.fromRGB(30, 41, 59),
}, mainFrame)
addCorner(header, 14)

create("TextLabel", {
	Size = UDim2.new(1, -180, 1, 0),
	Position = UDim2.fromOffset(14, 0),
	BackgroundTransparency = 1,
	Text = "🎵 คลังเพลงทั้งหมด",
	TextColor3 = Color3.fromRGB(248, 250, 252),
	Font = Enum.Font.GothamBold,
	TextSize = 16,
	TextXAlignment = Enum.TextXAlignment.Left,
}, header)

local mixerToggleBtn = create("TextButton", {
	Name = "MixerButton",
	Size = UDim2.fromOffset(82, 30),
	Position = UDim2.new(1, -162, 0.5, -15),
	BackgroundColor3 = Color3.fromRGB(56, 189, 248),
	TextColor3 = Color3.fromRGB(15, 23, 42),
	Font = Enum.Font.GothamBold,
	TextSize = 13,
	Text = "🎛️ Mixer",
}, header)
addCorner(mixerToggleBtn, 8)

local refreshBtn = create("TextButton", {
	Size = UDim2.fromOffset(32, 30),
	Position = UDim2.new(1, -74, 0.5, -15),
	BackgroundColor3 = Color3.fromRGB(51, 65, 85),
	TextColor3 = Color3.fromRGB(248, 250, 252),
	Font = Enum.Font.GothamBold,
	TextSize = 14,
	Text = "↻",
}, header)
addCorner(refreshBtn, 8)

local closeBtn = create("TextButton", {
	Size = UDim2.fromOffset(32, 30),
	Position = UDim2.new(1, -38, 0.5, -15),
	BackgroundColor3 = Color3.fromRGB(239, 68, 68),
	TextColor3 = Color3.fromRGB(255, 255, 255),
	Font = Enum.Font.GothamBold,
	TextSize = 14,
	Text = "✕",
}, header)
addCorner(closeBtn, 8)

-- Search Box + Output Mode Toggle
local searchBox = create("TextBox", {
	Size = UDim2.new(1, -162, 0, 34),
	Position = UDim2.fromOffset(12, 58),
	BackgroundColor3 = Color3.fromRGB(30, 41, 59),
	TextColor3 = Color3.fromRGB(248, 250, 252),
	PlaceholderText = "ค้นหาชื่อเพลง หรือ Asset ID...",
	PlaceholderColor3 = Color3.fromRGB(148, 163, 184),
	Font = Enum.Font.Gotham,
	TextSize = 13,
	Text = "",
	ClearTextOnFocus = false,
}, mainFrame)
addCorner(searchBox, 8)
create("UIPadding", { PaddingLeft = UDim.new(0, 10), PaddingRight = UDim.new(0, 10) }, searchBox)

local outputModeBtn = create("TextButton", {
	Name = "OutputModeButton",
	Size = UDim2.fromOffset(132, 34),
	Position = UDim2.new(1, -144, 0, 58),
	BackgroundColor3 = Color3.fromRGB(51, 65, 85),
	TextColor3 = Color3.fromRGB(248, 250, 252),
	Font = Enum.Font.GothamBold,
	TextSize = 12,
	Text = "🔊 ลำโพงส่วนตัว",
}, mainFrame)
addCorner(outputModeBtn, 8)

-- Song List ScrollingFrame
local songListFrame = create("ScrollingFrame", {
	Size = UDim2.new(1, -24, 1, -244),
	Position = UDim2.fromOffset(12, 100),
	BackgroundColor3 = Color3.fromRGB(11, 17, 32),
	BorderSizePixel = 0,
	ScrollBarThickness = 6,
	CanvasSize = UDim2.fromOffset(0, 0),
	AutomaticCanvasSize = Enum.AutomaticSize.Y,
}, mainFrame)
addCorner(songListFrame, 10)

create("UIListLayout", {
	Padding = UDim.new(0, 6),
	SortOrder = Enum.SortOrder.LayoutOrder,
}, songListFrame)
create("UIPadding", {
	PaddingTop = UDim.new(0, 8),
	PaddingBottom = UDim.new(0, 8),
	PaddingLeft = UDim.new(0, 8),
	PaddingRight = UDim.new(0, 8),
}, songListFrame)

-- dB Meter Bar (ระบบวัด dB)
local dbPanel = create("Frame", {
	Name = "DbMeterPanel",
	Size = UDim2.new(1, -24, 0, 42),
	Position = UDim2.new(0, 12, 1, -136),
	BackgroundColor3 = Color3.fromRGB(20, 28, 46),
}, mainFrame)
addCorner(dbPanel, 8)

local dbLabel = create("TextLabel", {
	Size = UDim2.new(1, -16, 0, 18),
	Position = UDim2.fromOffset(8, 3),
	BackgroundTransparency = 1,
	Text = "📊 วัดเสียง: 0.0 dB  |  Peak: 0.0 dB",
	TextColor3 = Color3.fromRGB(226, 232, 240),
	Font = Enum.Font.GothamBold,
	TextSize = 11,
	TextXAlignment = Enum.TextXAlignment.Left,
}, dbPanel)

local dbTrack = create("Frame", {
	Size = UDim2.new(1, -16, 0, 10),
	Position = UDim2.fromOffset(8, 25),
	BackgroundColor3 = Color3.fromRGB(11, 17, 32),
}, dbPanel)
addCorner(dbTrack, 5)

local dbFill = create("Frame", {
	Size = UDim2.new(0, 0, 1, 0),
	BackgroundColor3 = Color3.fromRGB(34, 197, 94),
}, dbTrack)
addCorner(dbFill, 5)

-- Now Playing Bar
local nowPlayingBar = create("Frame", {
	Size = UDim2.new(1, -24, 0, 78),
	Position = UDim2.new(0, 12, 1, -88),
	BackgroundColor3 = Color3.fromRGB(30, 41, 59),
}, mainFrame)
addCorner(nowPlayingBar, 10)

local nowPlayingLabel = create("TextLabel", {
	Size = UDim2.new(1, -20, 0, 24),
	Position = UDim2.fromOffset(10, 6),
	BackgroundTransparency = 1,
	Text = "ยังไม่ได้เลือกเพลง",
	TextColor3 = Color3.fromRGB(248, 250, 252),
	Font = Enum.Font.GothamBold,
	TextSize = 13,
	TextXAlignment = Enum.TextXAlignment.Left,
	TextTruncate = Enum.TextTruncate.AtEnd,
}, nowPlayingBar)

local playPauseBtn = create("TextButton", {
	Size = UDim2.fromOffset(92, 32),
	Position = UDim2.fromOffset(10, 36),
	BackgroundColor3 = Color3.fromRGB(34, 197, 94),
	TextColor3 = Color3.fromRGB(15, 23, 42),
	Font = Enum.Font.GothamBold,
	TextSize = 13,
	Text = "▶ เล่น",
}, nowPlayingBar)
addCorner(playPauseBtn, 8)

local stopBtn = create("TextButton", {
	Size = UDim2.fromOffset(74, 32),
	Position = UDim2.fromOffset(110, 36),
	BackgroundColor3 = Color3.fromRGB(239, 68, 68),
	TextColor3 = Color3.fromRGB(255, 255, 255),
	Font = Enum.Font.GothamBold,
	TextSize = 13,
	Text = "■ หยุด",
}, nowPlayingBar)
addCorner(stopBtn, 8)

local loopBtn = create("TextButton", {
	Size = UDim2.fromOffset(82, 32),
	Position = UDim2.fromOffset(192, 36),
	BackgroundColor3 = Color3.fromRGB(51, 65, 85),
	TextColor3 = Color3.fromRGB(226, 232, 240),
	Font = Enum.Font.GothamBold,
	TextSize = 12,
	Text = "🔁 วนซ้ำ: ปิด",
}, nowPlayingBar)
addCorner(loopBtn, 8)

local timeLabel = create("TextLabel", {
	Size = UDim2.fromOffset(100, 32),
	Position = UDim2.new(1, -110, 0, 36),
	BackgroundTransparency = 1,
	Text = "0:00 / 0:00",
	TextColor3 = Color3.fromRGB(148, 163, 184),
	Font = Enum.Font.Gotham,
	TextSize = 12,
	TextXAlignment = Enum.TextXAlignment.Right,
}, nowPlayingBar)

-- ==========================================
-- MIXER PANEL
-- ==========================================
local mixerFrame = create("Frame", {
	Name = "MixerPanel",
	Size = UDim2.fromOffset(300, 370),
	Position = UDim2.new(0, 458, 1, -446),
	BackgroundColor3 = Color3.fromRGB(15, 23, 42),
	Visible = false,
}, screenGui)
addCorner(mixerFrame, 14)
create("UIStroke", { Color = Color3.fromRGB(56, 189, 248), Thickness = 1.5 }, mixerFrame)

local mixerHeader = create("Frame", {
	Size = UDim2.new(1, 0, 0, 42),
	BackgroundColor3 = Color3.fromRGB(30, 41, 59),
}, mixerFrame)
addCorner(mixerHeader, 14)

create("TextLabel", {
	Size = UDim2.new(1, -80, 1, 0),
	Position = UDim2.fromOffset(14, 0),
	BackgroundTransparency = 1,
	Text = "🎛️ Audio Mixer",
	TextColor3 = Color3.fromRGB(248, 250, 252),
	Font = Enum.Font.GothamBold,
	TextSize = 15,
	TextXAlignment = Enum.TextXAlignment.Left,
}, mixerHeader)

local mixerResetBtn = create("TextButton", {
	Size = UDim2.fromOffset(64, 26),
	Position = UDim2.new(1, -74, 0.5, -13),
	BackgroundColor3 = Color3.fromRGB(51, 65, 85),
	TextColor3 = Color3.fromRGB(248, 250, 252),
	Font = Enum.Font.GothamBold,
	TextSize = 12,
	Text = "รีเซ็ต",
}, mixerHeader)
addCorner(mixerResetBtn, 6)

-- ==========================================
-- TRUCK GARAGE PANEL (โมเดลรถแห่ในตัวผู้เล่น)
-- ==========================================
local garageFrame = create("Frame", {
	Name = "GaragePanel",
	Size = UDim2.fromOffset(360, 360),
	Position = UDim2.new(0, 168, 1, -436),
	BackgroundColor3 = Color3.fromRGB(15, 23, 42),
	Visible = false,
}, screenGui)
addCorner(garageFrame, 14)
create("UIStroke", { Color = Color3.fromRGB(250, 204, 21), Thickness = 1.5 }, garageFrame)

local garageHeader = create("Frame", {
	Size = UDim2.new(1, 0, 0, 44),
	BackgroundColor3 = Color3.fromRGB(30, 41, 59),
}, garageFrame)
addCorner(garageHeader, 14)

create("TextLabel", {
	Size = UDim2.new(1, -54, 1, 0),
	Position = UDim2.fromOffset(14, 0),
	BackgroundTransparency = 1,
	Text = "🚚 คลังโมเดลรถแห่ของคุณ",
	TextColor3 = Color3.fromRGB(250, 204, 21),
	Font = Enum.Font.GothamBold,
	TextSize = 15,
	TextXAlignment = Enum.TextXAlignment.Left,
}, garageHeader)

local garageCloseBtn = create("TextButton", {
	Size = UDim2.fromOffset(30, 30),
	Position = UDim2.new(1, -38, 0.5, -15),
	BackgroundColor3 = Color3.fromRGB(239, 68, 68),
	TextColor3 = Color3.fromRGB(255, 255, 255),
	Font = Enum.Font.GothamBold,
	TextSize = 13,
	Text = "✕",
}, garageHeader)
addCorner(garageCloseBtn, 8)

local garageListFrame = create("ScrollingFrame", {
	Size = UDim2.new(1, -24, 1, -112),
	Position = UDim2.fromOffset(12, 54),
	BackgroundColor3 = Color3.fromRGB(11, 17, 32),
	BorderSizePixel = 0,
	ScrollBarThickness = 6,
	CanvasSize = UDim2.fromOffset(0, 0),
	AutomaticCanvasSize = Enum.AutomaticSize.Y,
}, garageFrame)
addCorner(garageListFrame, 10)
create("UIListLayout", { Padding = UDim.new(0, 8), SortOrder = Enum.SortOrder.LayoutOrder }, garageListFrame)
create("UIPadding", { PaddingTop = UDim.new(0, 8), PaddingBottom = UDim.new(0, 8), PaddingLeft = UDim.new(0, 8), PaddingRight = UDim.new(0, 8) }, garageListFrame)

local garageSpawnBtn = create("TextButton", {
	Size = UDim2.new(1, -24, 0, 38),
	Position = UDim2.new(0, 12, 1, -48),
	BackgroundColor3 = Color3.fromRGB(250, 204, 21),
	TextColor3 = Color3.fromRGB(15, 23, 42),
	Font = Enum.Font.GothamBold,
	TextSize = 14,
	Text = "🚚 เสกรถแห่ที่เลือก",
}, garageFrame)
addCorner(garageSpawnBtn, 10)

local sliderSetters = {}

local function scheduleSaveMixer()
	if not savePlayerMixerRemote then return end
	if saveMixerThread then
		task.cancel(saveMixerThread)
	end
	saveMixerThread = task.delay(0.6, function()
		savePlayerMixerRemote:FireServer({
			volume = musicSound.Volume,
			playbackSpeed = musicSound.PlaybackSpeed,
			lowGain = eqEffect.LowGain,
			midGain = eqEffect.MidGain,
			highGain = eqEffect.HighGain,
			reverbEnabled = reverbEffect.Enabled,
		})
	end)
end

local function syncTruckMixer(shouldSave)
	if controlTruckMusicRemote and hasTruck then
		controlTruckMusicRemote:FireServer("mixer", {
			volume = musicSound.Volume,
			playbackSpeed = musicSound.PlaybackSpeed,
			lowGain = eqEffect.LowGain,
			midGain = eqEffect.MidGain,
			highGain = eqEffect.HighGain,
			reverbEnabled = reverbEffect.Enabled,
		})
	end
	if shouldSave ~= false then
		scheduleSaveMixer()
	end
end

local function createSlider(key, title, yPos, minVal, maxVal, defaultVal, formatFn, onChange)
	local container = create("Frame", {
		Size = UDim2.new(1, -24, 0, 46),
		Position = UDim2.fromOffset(12, yPos),
		BackgroundTransparency = 1,
	}, mixerFrame)

	local label = create("TextLabel", {
		Size = UDim2.new(1, 0, 0, 18),
		BackgroundTransparency = 1,
		Text = title .. ": " .. formatFn(defaultVal),
		TextColor3 = Color3.fromRGB(226, 232, 240),
		Font = Enum.Font.GothamSemibold,
		TextSize = 12,
		TextXAlignment = Enum.TextXAlignment.Left,
	}, container)

	local track = create("Frame", {
		Size = UDim2.new(1, 0, 0, 10),
		Position = UDim2.fromOffset(0, 24),
		BackgroundColor3 = Color3.fromRGB(30, 41, 59),
	}, container)
	addCorner(track, 5)

	local alpha0 = math.clamp((defaultVal - minVal) / (maxVal - minVal), 0, 1)
	local fill = create("Frame", {
		Size = UDim2.new(alpha0, 0, 1, 0),
		BackgroundColor3 = Color3.fromRGB(56, 189, 248),
	}, track)
	addCorner(fill, 5)

	local dragging = false

	local function applyValue(val, skipSave)
		val = math.clamp(val, minVal, maxVal)
		local alpha = (val - minVal) / (maxVal - minVal)
		fill.Size = UDim2.new(alpha, 0, 1, 0)
		label.Text = title .. ": " .. formatFn(val)
		onChange(val, skipSave)
	end

	local function updateFromInput(input)
		local relX = input.Position.X - track.AbsolutePosition.X
		local alpha = math.clamp(relX / math.max(track.AbsoluteSize.X, 1), 0, 1)
		applyValue(minVal + (maxVal - minVal) * alpha, false)
	end

	track.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then
			dragging = true
			updateFromInput(input)
		end
	end)

	UserInputService.InputChanged:Connect(function(input)
		if dragging and (input.UserInputType == Enum.UserInputType.MouseMovement or input.UserInputType == Enum.UserInputType.Touch) then
			updateFromInput(input)
		end
	end)

	UserInputService.InputEnded:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then
			dragging = false
		end
	end)

	sliderSetters[key] = function(val, skipSave)
		applyValue(val ~= nil and val or defaultVal, skipSave)
	end
end

createSlider("volume", "ความดัง (Volume)", 52, 0, 2, 0.5, function(v)
	return string.format("%d%%", math.round(v * 100))
end, function(v, skipSave)
	musicSound.Volume = v
	syncTruckMixer(not skipSave)
end)

createSlider("playbackSpeed", "ความเร็ว / Pitch", 104, 0.5, 2.0, 1.0, function(v)
	return string.format("%.2fx", v)
end, function(v, skipSave)
	musicSound.PlaybackSpeed = v
	syncTruckMixer(not skipSave)
end)

createSlider("lowGain", "เบส (Low EQ)", 156, -20, 10, 0, function(v)
	return string.format("%.1f dB", v)
end, function(v, skipSave)
	eqEffect.LowGain = v
	syncTruckMixer(not skipSave)
end)

createSlider("midGain", "เสียงกลาง (Mid EQ)", 208, -20, 10, 0, function(v)
	return string.format("%.1f dB", v)
end, function(v, skipSave)
	eqEffect.MidGain = v
	syncTruckMixer(not skipSave)
end)

createSlider("highGain", "เสียงแหลม (High EQ)", 260, -20, 10, 0, function(v)
	return string.format("%.1f dB", v)
end, function(v, skipSave)
	eqEffect.HighGain = v
	syncTruckMixer(not skipSave)
end)

local reverbToggleBtn = create("TextButton", {
	Size = UDim2.new(1, -24, 0, 36),
	Position = UDim2.fromOffset(12, 318),
	BackgroundColor3 = Color3.fromRGB(51, 65, 85),
	TextColor3 = Color3.fromRGB(248, 250, 252),
	Font = Enum.Font.GothamBold,
	TextSize = 13,
	Text = "Reverb (เสียงก้อง): ปิด",
}, mixerFrame)
addCorner(reverbToggleBtn, 8)

local function applyReverbUI(enabled)
	reverbEffect.Enabled = enabled == true
	reverbToggleBtn.Text = reverbEffect.Enabled and "Reverb (เสียงก้อง): เปิด" or "Reverb (เสียงก้อง): ปิด"
	reverbToggleBtn.BackgroundColor3 = reverbEffect.Enabled and Color3.fromRGB(34, 197, 94) or Color3.fromRGB(51, 65, 85)
end

reverbToggleBtn.MouseButton1Click:Connect(function()
	applyReverbUI(not reverbEffect.Enabled)
	syncTruckMixer(true)
end)

mixerResetBtn.MouseButton1Click:Connect(function()
	for _, setter in pairs(sliderSetters) do
		setter(nil, true)
	end
	applyReverbUI(false)
	syncTruckMixer(true)
end)

local function renderGarage()
	for _, child in ipairs(garageListFrame:GetChildren()) do
		if child:IsA("Frame") or child:IsA("TextButton") then
			child:Destroy()
		end
	end

	for i, item in ipairs(truckCatalog) do
		local owned = hasOwnedModel(item.id)
		local equipped = playerProfile.equippedModel == item.id

		local row = create("Frame", {
			LayoutOrder = i,
			Size = UDim2.new(1, 0, 0, 64),
			BackgroundColor3 = equipped and Color3.fromRGB(30, 58, 138) or Color3.fromRGB(30, 41, 59),
		}, garageListFrame)
		addCorner(row, 8)

		create("TextLabel", {
			Size = UDim2.new(1, -110, 0, 22),
			Position = UDim2.fromOffset(10, 8),
			BackgroundTransparency = 1,
			Text = item.name,
			TextColor3 = Color3.fromRGB(248, 250, 252),
			Font = Enum.Font.GothamBold,
			TextSize = 13,
			TextXAlignment = Enum.TextXAlignment.Left,
		}, row)

		create("TextLabel", {
			Size = UDim2.new(1, -110, 0, 20),
			Position = UDim2.fromOffset(10, 32),
			BackgroundTransparency = 1,
			Text = owned and item.description or "🔒 ยังไม่มีโมเดลนี้ในตัว",
			TextColor3 = owned and Color3.fromRGB(148, 163, 184) or Color3.fromRGB(248, 113, 113),
			Font = Enum.Font.Gotham,
			TextSize = 11,
			TextXAlignment = Enum.TextXAlignment.Left,
			TextTruncate = Enum.TextTruncate.AtEnd,
		}, row)

		local actionBtn = create("TextButton", {
			Size = UDim2.fromOffset(90, 32),
			Position = UDim2.new(1, -98, 0.5, -16),
			BackgroundColor3 = equipped and Color3.fromRGB(34, 197, 94) or (owned and Color3.fromRGB(56, 189, 248) or Color3.fromRGB(51, 65, 85)),
			TextColor3 = owned and Color3.fromRGB(15, 23, 42) or Color3.fromRGB(148, 163, 184),
			Font = Enum.Font.GothamBold,
			TextSize = 12,
			Text = equipped and "✓ ใช้งานอยู่" or (owned and "เลือกใช้" or "ล็อกอยู่"),
		}, row)
		addCorner(actionBtn, 6)

		actionBtn.MouseButton1Click:Connect(function()
			if not owned or not equipTruckModelRemote then return end
			local res = equipTruckModelRemote:InvokeServer(item.id)
			if type(res) == "table" and res.ok and res.profile then
				playerProfile = res.profile
				renderGarage()
			end
		end)
	end
end

local function updateOutputModeUI()
	if useTruckAudio and hasTruck then
		outputModeBtn.Text = "🚚 ลำโพงรถแห่"
		outputModeBtn.BackgroundColor3 = Color3.fromRGB(250, 204, 21)
		outputModeBtn.TextColor3 = Color3.fromRGB(15, 23, 42)
	else
		useTruckAudio = false
		outputModeBtn.Text = "🔊 ลำโพงส่วนตัว"
		outputModeBtn.BackgroundColor3 = Color3.fromRGB(51, 65, 85)
		outputModeBtn.TextColor3 = Color3.fromRGB(248, 250, 252)
	end
end

local function playSong(song)
	currentSong = song
	local assetId = tostring(song.assetId or "")
	if useTruckAudio and hasTruck and controlTruckMusicRemote then
		musicSound:Stop()
		controlTruckMusicRemote:FireServer("play", { assetId = assetId })
		syncTruckMixer(false)
		nowPlayingLabel.Text = string.format("🚚 รถแห่: %s (ID: %s)", tostring(song.title or "Unknown"), assetId)
	else
		musicSound:Stop()
		musicSound.SoundId = "rbxassetid://" .. assetId
		musicSound.TimePosition = 0
		musicSound:Play()
		nowPlayingLabel.Text = string.format("กำลังเล่น: %s (ID: %s)", tostring(song.title or "Unknown"), assetId)
	end
	playPauseBtn.Text = "⏸ พัก"
end

local function renderSongs()
	for _, child in ipairs(songListFrame:GetChildren()) do
		if child:IsA("TextButton") or child:IsA("TextLabel") then
			child:Destroy()
		end
	end

	local query = string.lower(searchBox.Text or "")
	local shown = 0

	for i, song in ipairs(allSongs) do
		local titleStr = tostring(song.title or "Untitled")
		local artistStr = tostring(song.artist or "")
		local assetStr = tostring(song.assetId or "")

		local matches = query == ""
			or string.find(string.lower(titleStr), query, 1, true)
			or string.find(string.lower(artistStr), query, 1, true)
			or string.find(string.lower(assetStr), query, 1, true)

		if matches then
			shown += 1
			local row = create("TextButton", {
				LayoutOrder = i,
				Size = UDim2.new(1, 0, 0, 52),
				BackgroundColor3 = Color3.fromRGB(30, 41, 59),
				Text = "",
				AutoButtonColor = true,
			}, songListFrame)
			addCorner(row, 8)

			create("TextLabel", {
				Size = UDim2.new(1, -90, 0, 22),
				Position = UDim2.fromOffset(10, 6),
				BackgroundTransparency = 1,
				Text = titleStr,
				TextColor3 = Color3.fromRGB(248, 250, 252),
				Font = Enum.Font.GothamBold,
				TextSize = 13,
				TextXAlignment = Enum.TextXAlignment.Left,
				TextTruncate = Enum.TextTruncate.AtEnd,
			}, row)

			create("TextLabel", {
				Size = UDim2.new(1, -90, 0, 18),
				Position = UDim2.fromOffset(10, 28),
				BackgroundTransparency = 1,
				Text = string.format("ID: %s  |  %s", assetStr, formatTime(song.durationSec)),
				TextColor3 = Color3.fromRGB(148, 163, 184),
				Font = Enum.Font.Gotham,
				TextSize = 11,
				TextXAlignment = Enum.TextXAlignment.Left,
			}, row)

			local playBadge = create("TextLabel", {
				Size = UDim2.fromOffset(68, 28),
				Position = UDim2.new(1, -76, 0.5, -14),
				BackgroundColor3 = Color3.fromRGB(56, 189, 248),
				Text = "▶ เปิด",
				TextColor3 = Color3.fromRGB(15, 23, 42),
				Font = Enum.Font.GothamBold,
				TextSize = 12,
			}, row)
			addCorner(playBadge, 6)

			row.MouseButton1Click:Connect(function()
				playSong(song)
			end)
		end
	end

	if shown == 0 then
		create("TextLabel", {
			Size = UDim2.new(1, 0, 0, 48),
			BackgroundTransparency = 1,
			Text = "ไม่พบเพลงในคลัง",
			TextColor3 = Color3.fromRGB(148, 163, 184),
			Font = Enum.Font.Gotham,
			TextSize = 13,
		}, songListFrame)
	end
end

-- Button Connections
openMusicBtn.MouseButton1Click:Connect(function()
	mainFrame.Visible = not mainFrame.Visible
	if not mainFrame.Visible then
		mixerFrame.Visible = false
	end
end)

closeBtn.MouseButton1Click:Connect(function()
	mainFrame.Visible = false
	mixerFrame.Visible = false
end)

mixerToggleBtn.MouseButton1Click:Connect(function()
	mixerFrame.Visible = not mixerFrame.Visible
end)

openGarageBtn.MouseButton1Click:Connect(function()
	garageFrame.Visible = not garageFrame.Visible
	if garageFrame.Visible then
		renderGarage()
	end
end)

garageCloseBtn.MouseButton1Click:Connect(function()
	garageFrame.Visible = false
end)

outputModeBtn.MouseButton1Click:Connect(function()
	if not hasTruck then
		nowPlayingLabel.Text = "กรุณาเสกรถแห่จากปุ่ม '🚚 รถแห่' ก่อน"
		return
	end
	useTruckAudio = not useTruckAudio
	updateOutputModeUI()
end)

garageSpawnBtn.MouseButton1Click:Connect(function()
	if not spawnTruckRemote then return end
	if not hasTruck then
		local modelId = playerProfile.equippedModel or "starter_truck"
		if not hasOwnedModel(modelId) then
			garageSpawnBtn.Text = "❌ คุณยังไม่มีโมเดลนี้ในตัว"
			return
		end
		garageSpawnBtn.Text = "⏳ กำลังเสกรถแห่..."
		local res = spawnTruckRemote:InvokeServer(modelId)
		if type(res) == "table" and res.ok then
			hasTruck = true
			useTruckAudio = true
			garageSpawnBtn.Text = "🗑️ เก็บรถแห่"
			garageSpawnBtn.BackgroundColor3 = Color3.fromRGB(239, 68, 68)
			garageSpawnBtn.TextColor3 = Color3.fromRGB(255, 255, 255)
			updateOutputModeUI()
			syncTruckMixer(false)
		else
			garageSpawnBtn.Text = (type(res) == "table" and res.error) or "เสกรถไม่สำเร็จ"
		end
	else
		if despawnTruckRemote then
			despawnTruckRemote:InvokeServer()
		end
		hasTruck = false
		useTruckAudio = false
		garageSpawnBtn.Text = "🚚 เสกรถแห่ที่เลือก"
		garageSpawnBtn.BackgroundColor3 = Color3.fromRGB(250, 204, 21)
		garageSpawnBtn.TextColor3 = Color3.fromRGB(15, 23, 42)
		updateOutputModeUI()
	end
end)

playPauseBtn.MouseButton1Click:Connect(function()
	if not currentSong then return end
	if useTruckAudio and hasTruck and controlTruckMusicRemote then
		if playPauseBtn.Text == "⏸ พัก" then
			controlTruckMusicRemote:FireServer("pause")
			playPauseBtn.Text = "▶ เล่นต่อ"
		else
			controlTruckMusicRemote:FireServer("resume")
			playPauseBtn.Text = "⏸ พัก"
		end
		return
	end
	if musicSound.IsPlaying then
		musicSound:Pause()
		playPauseBtn.Text = "▶ เล่นต่อ"
	else
		musicSound:Resume()
		playPauseBtn.Text = "⏸ พัก"
	end
end)

stopBtn.MouseButton1Click:Connect(function()
	musicSound:Stop()
	if hasTruck and controlTruckMusicRemote then
		controlTruckMusicRemote:FireServer("stop")
	end
	playPauseBtn.Text = "▶ เล่น"
end)

loopBtn.MouseButton1Click:Connect(function()
	musicSound.Looped = not musicSound.Looped
	if hasTruck and controlTruckMusicRemote then
		controlTruckMusicRemote:FireServer("loop", { looped = musicSound.Looped })
	end
	loopBtn.Text = musicSound.Looped and "🔁 วนซ้ำ: เปิด" or "🔁 วนซ้ำ: ปิด"
	loopBtn.BackgroundColor3 = musicSound.Looped and Color3.fromRGB(34, 197, 94) or Color3.fromRGB(51, 65, 85)
end)

searchBox:GetPropertyChangedSignal("Text"):Connect(renderSongs)

refreshBtn.MouseButton1Click:Connect(function()
	refreshBtn.Text = "..."
	local updated = refreshSongsRemote:InvokeServer()
	if type(updated) == "table" then
		allSongs = updated
		renderSongs()
	end
	refreshBtn.Text = "↻"
end)

songsUpdatedEvent.OnClientEvent:Connect(function(songs)
	if type(songs) == "table" then
		allSongs = songs
		renderSongs()
	end
end)

-- Real-time dB Meter & Time Display
RunService.RenderStepped:Connect(function()
	local activeSound = musicSound
	if useTruckAudio and hasTruck then
		local truckModel = Workspace:FindFirstChild("ParadeTruck_" .. player.Name)
		local truckSound = truckModel and truckModel:FindFirstChild("TruckSound", true)
		if truckSound and truckSound:IsA("Sound") then
			activeSound = truckSound
		end
	end

	local loudness = 0
	if activeSound and activeSound.IsPlaying then
		loudness = activeSound.PlaybackLoudness
		timeLabel.Text = string.format("%s / %s", formatTime(activeSound.TimePosition), formatTime(activeSound.TimeLength))
	elseif activeSound and activeSound.IsPaused then
		timeLabel.Text = string.format("%s / %s", formatTime(activeSound.TimePosition), formatTime(activeSound.TimeLength))
	else
		timeLabel.Text = "0:00 / 0:00"
	end

	-- Convert PlaybackLoudness (0..1000) to dB scale (0..120 dB)
	local db = 0
	if loudness > 0.5 then
		local norm = math.clamp(loudness / 1000, 0.0001, 1)
		db = math.clamp(120 + 20 * math.log10(norm), 0, 120)
	end

	local now = os.clock()
	if db >= peakDb or (now - lastPeakTime) > 2.0 then
		peakDb = db
		lastPeakTime = now
	end

	dbLabel.Text = string.format("📊 วัดเสียง: %.1f dB  |  Peak: %.1f dB", db, peakDb)
	local alpha = math.clamp(db / 120, 0, 1)
	dbFill.Size = UDim2.new(alpha, 0, 1, 0)
	if db >= 95 then
		dbFill.BackgroundColor3 = Color3.fromRGB(239, 68, 68)
	elseif db >= 75 then
		dbFill.BackgroundColor3 = Color3.fromRGB(250, 204, 21)
	else
		dbFill.BackgroundColor3 = Color3.fromRGB(34, 197, 94)
	end
end)

-- Initial load: songs + truck catalog + saved player profile
task.spawn(function()
	local initialSongs = getSongsRemote:InvokeServer()
	if type(initialSongs) == "table" then
		allSongs = initialSongs
		renderSongs()
	end

	if getTruckCatalogRemote then
		local cat = getTruckCatalogRemote:InvokeServer()
		if type(cat) == "table" then
			truckCatalog = cat
		end
	end

	if getPlayerProfileRemote then
		local prof = getPlayerProfileRemote:InvokeServer()
		if type(prof) == "table" then
			playerProfile = prof
			if type(prof.mixer) == "table" then
				for k, setter in pairs(sliderSetters) do
					if prof.mixer[k] ~= nil then
						setter(prof.mixer[k], true)
					end
				end
				applyReverbUI(prof.mixer.reverbEnabled == true)
			end
		end
	end

	renderGarage()
end)
