import { reverseModules } from 'vba-to-js/reverse';
import { translateModules } from 'vba-to-js/translate';

const { modules } = translateModules([
	{
		name: 'Module1',
		kind: 'standard',
		source: `#If VBA7 Then
Private handle As LongPtr
#Else
Private handle As Long ' before Office 2010
#End If
Public Sub Main()
    #If Mac Then
        Debug.Print "Mac"
    #Else
        Debug.Print "Windows"; handle ' the default
    #End If
End Sub`,
	},
]);
const files = modules.map((m) => ({ fileName: m.fileName, source: m.code }));
console.log(files[0]?.source);
console.log(reverseModules(files).modules[0]?.code);
