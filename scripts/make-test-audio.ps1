# make-test-audio.ps1
#
# Regenerates the bundled test WAV files used by the speech-to-text
# acceptance test and the Doctor screen's 3-second transcription check.
# Uses Windows' built-in speech synthesis (System.Speech), so no network or
# extra tools are needed.
#
# Outputs (16 kHz, mono, 16-bit PCM):
#   resources/test-audio/update_gpa.wav  "update my GPA on the resume"
#   resources/test-audio/silence_2s.wav  2 seconds of silence
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/make-test-audio.ps1

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root 'resources\test-audio'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

Add-Type -AssemblyName System.Speech

# --- 1. Spoken sentence -----------------------------------------------------
$speechPath = Join-Path $outDir 'update_gpa.wav'
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
    $synth.SetOutputToWaveFile($speechPath, $format)
    # Speak deliberately so the transcription is clean.
    $synth.Rate = -1
    $synth.Speak('update my GPA on the resume')
}
finally {
    $synth.Dispose()
}
Write-Output "wrote $speechPath"

# --- 2. Two seconds of silence ---------------------------------------------
function Write-WavSilence {
    param([string]$Path, [int]$SampleRate, [int]$Channels, [int]$BitsPerSample, [double]$Seconds)

    $numSamples = [int]($SampleRate * $Seconds)
    $bytesPerSample = [int]($BitsPerSample / 8)
    $blockAlign = $Channels * $bytesPerSample
    $dataSize = $numSamples * $blockAlign
    $byteRate = $SampleRate * $blockAlign

    $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Create)
    $writer = New-Object System.IO.BinaryWriter($stream)
    try {
        $writer.Write([System.Text.Encoding]::ASCII.GetBytes('RIFF'))
        $writer.Write([int](36 + $dataSize))
        $writer.Write([System.Text.Encoding]::ASCII.GetBytes('WAVE'))
        $writer.Write([System.Text.Encoding]::ASCII.GetBytes('fmt '))
        $writer.Write([int]16)
        $writer.Write([int16]1)                 # PCM
        $writer.Write([int16]$Channels)
        $writer.Write([int]$SampleRate)
        $writer.Write([int]$byteRate)
        $writer.Write([int16]$blockAlign)
        $writer.Write([int16]$BitsPerSample)
        $writer.Write([System.Text.Encoding]::ASCII.GetBytes('data'))
        $writer.Write([int]$dataSize)
        $zero = New-Object byte[] $dataSize   # silence = all zero samples
        $writer.Write($zero)
    }
    finally {
        $writer.Dispose()
        $stream.Dispose()
    }
    Write-Output "wrote $Path"
}

$silencePath = Join-Path $outDir 'silence_2s.wav'
Write-WavSilence -Path $silencePath -SampleRate 16000 -Channels 1 -BitsPerSample 16 -Seconds 2
