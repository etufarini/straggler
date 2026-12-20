import Foundation
import Virtualization

// Only two inherited pipes cross the VM boundary. No disks, shares or NICs.
guard CommandLine.arguments.count == 3, VZVirtualMachine.isSupported else { exit(1) }
let loader = VZLinuxBootLoader(kernelURL: URL(fileURLWithPath: CommandLine.arguments[1]))
loader.initialRamdiskURL = URL(fileURLWithPath: CommandLine.arguments[2])
loader.commandLine = "console=hvc0 quiet panic=-1"
let config = VZVirtualMachineConfiguration()
config.bootLoader = loader
config.cpuCount = 2
config.memorySize = 1024 * 1024 * 1024
config.entropyDevices = [VZVirtioEntropyDeviceConfiguration()]
let port = VZVirtioConsoleDeviceSerialPortConfiguration()
port.attachment = VZFileHandleSerialPortAttachment(
    fileHandleForReading: .standardInput, fileHandleForWriting: .standardOutput)
config.serialPorts = [port]
try config.validate()
let machine = VZVirtualMachine(configuration: config)
machine.start { result in
    if case .failure(let error) = result {
        FileHandle.standardError.write(Data(error.localizedDescription.utf8))
        exit(1)
    }
}
let parent = DispatchSource.makeProcessSource(identifier: getppid(), eventMask: .exit, queue: .main)
parent.setEventHandler { exit(0) }
parent.resume()
if getppid() == 1 { exit(0) }
dispatchMain()
