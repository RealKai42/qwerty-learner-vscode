import { KeySoundType } from '../typings'
import { AudioPlayer } from './AudioPlayer'

export class KeySoundService {
  constructor(
    private readonly audioPlayer: AudioPlayer,
    private readonly isEnabled: () => boolean,
  ) {}

  public play(type: KeySoundType): void {
    if (!this.isEnabled()) return
    this.audioPlayer.playKey(type)
  }
}
